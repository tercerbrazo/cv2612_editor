/*
 * Tests for the instrument importers (TFI/VGI/DMP) and the DMP writer.
 * Run with: node scripts/test-import.mjs
 * (Node >= 22.18 strips the TS types of the imported modules natively.)
 *
 * Fixtures are synthesized from the published format specs (vgmrips /
 * Plutiedev / DMP_SPECS.txt), cross-checked against the reference parser
 * in rhargreaves/deflemask-preset-viewer. The two historical traps these
 * tests exist to freeze:
 *   - operator order: the files store S1,S3,S2,S4 — which IS this
 *     editor's operators[] order (firmware maps op index straight to the
 *     register slot), so a correct import does NOT reorder.
 *   - detune: files use 0..6 with 3 = neutral; the editor, files and sync
 *     stay in 0..6 — the firmware remaps to the chip's DT1 register.
 */
import assert from 'node:assert/strict'
import { ImportReport } from '../src/utils/importReport.ts'
import { readDmp } from '../src/utils/readDmp.ts'
import { readFui } from '../src/utils/readFui.ts'
import {
  INSTRUMENT_FILE_ACCEPT,
  readInstrumentFile,
} from '../src/utils/readInstrumentFile.ts'
import { readTfi } from '../src/utils/readTfi.ts'
import { readVGI } from '../src/utils/readVgi.ts'
import { writeDmp } from '../src/utils/writeDmp.ts'

let passed = 0
const ok = (name) => {
  passed++
  console.log(`ok - ${name}`)
}

// ---------------------------------------------------------------------------
// ImportReport: detune and out-of-range fields
// ---------------------------------------------------------------------------
{
  // files store detune 0..7 with 3 = centre; Furnace's dtTable sends 7 to register 4 (-0), like 3
  const r = new ImportReport()
  assert.deepEqual(
    [0, 1, 2, 3, 4, 5, 6, 7].map((d) => r.detune('op', d)),
    [0, 1, 2, 3, 4, 5, 6, 3],
  )
  assert.deepEqual(r.notes, [], 'every 3-bit detune is valid: no notes')
  assert.equal(r.detune('op 2', 11), 3, '11 keeps its low 3 bits')
  assert.deepEqual(r.notes, [
    'op 2 detune 11 is out of range (0..7), read as 3',
  ])
  assert.equal(r.field('level', 200, 7), 72)
  assert.equal(r.notes.length, 2)
  r.unsupported('op 1', 'SSG-EG', 0)
  assert.equal(r.notes.length, 2, 'SSG-EG 0 is no loss')
  r.size(42, 42)
  r.size(45, 42)
  assert.equal(r.notes.at(-1), '3 extra bytes after the instrument ignored')
  ok(
    'ImportReport: detune 7 reads as 3; out-of-range, unsupported and extra bytes are noted',
  )
}

// ---------------------------------------------------------------------------
// TFI
// ---------------------------------------------------------------------------
const tfiOp = (i) => [
  // mul, dt, tl, rs, ar, dr, d2r, rr, sl, ssg — distinct per op
  1 + i,
  3 + (i === 1 ? 2 : 0),
  10 * i,
  i % 4,
  31 - i,
  5 + i,
  2 + i,
  15 - i,
  i,
  0,
]
{
  const bytes = new Uint8Array([
    2,
    5,
    ...tfiOp(0),
    ...tfiOp(1),
    ...tfiOp(2),
    ...tfiOp(3),
  ])
  const inst = readTfi(bytes)
  assert.ok(inst, 'TFI should parse')
  assert.equal(inst.al, 2)
  assert.equal(inst.fb, 5)
  assert.equal(inst.fms, 0)
  assert.equal(inst.ams, 0)
  // no reorder: file op i lands in operators[i]
  for (let i = 0; i < 4; i++) {
    const op = inst.operators[i]
    assert.equal(op.mul, 1 + i, `op${i} mul`)
    assert.equal(op.tl, 10 * i, `op${i} tl`)
    assert.equal(op.ar, 31 - i, `op${i} ar`)
    assert.equal(op.d1, 5 + i, `op${i} d1`)
    assert.equal(op.d2, 2 + i, `op${i} d2`)
    assert.equal(op.rr, 15 - i, `op${i} rr`)
    assert.equal(op.sl, i, `op${i} sl`)
    assert.equal(op.am, 0, `op${i} am (TFI has none)`)
  }
  // dt: ops use file 3 (neutral) except op1 which uses 5 (+2)
  assert.equal(inst.operators[0].det, 3, 'neutral file dt 3 stays 3')
  assert.equal(inst.operators[1].det, 5, 'file dt 5 stays 5')
  assert.equal(readTfi(bytes.subarray(0, 41)), null, 'short TFI rejected')
  ok('TFI: 42-byte layout, field mapping, detune')
}

// ---------------------------------------------------------------------------
// VGI
// ---------------------------------------------------------------------------
{
  // TFI-style ops but DR byte carries AM in bit 7; byte 2 is %00AA0FFF
  const vgiOp = (i, am) => {
    const o = tfiOp(i)
    const dr = o[5] | (am ? 0x80 : 0)
    return [o[0], o[1], o[2], o[3], o[4], dr, o[6], o[7], o[8], o[9]]
  }
  const fmsAms = (2 << 4) | 5 // AMS=2 (bits 4-5), FMS=5 (bits 0-2)
  const bytes = new Uint8Array([
    4,
    3,
    fmsAms,
    ...vgiOp(0, false),
    ...vgiOp(1, true),
    ...vgiOp(2, false),
    ...vgiOp(3, true),
  ])
  const inst = readVGI(bytes)
  assert.ok(inst, 'VGI should parse')
  assert.equal(inst.al, 4)
  assert.equal(inst.fb, 3)
  assert.equal(inst.fms, 5, 'FMS from bits 0-2')
  assert.equal(inst.ams, 2, 'AMS from bits 4-5')
  assert.equal(inst.operators[1].am, 1, 'AM flag from DR bit 7')
  assert.equal(inst.operators[1].d1, 6, 'DR without the AM bit')
  assert.equal(inst.operators[1].det, 5, 'file dt 5 stays 5')
  ok('VGI: FMS/AMS bit split, AM-in-DR, detune')
}

// ---------------------------------------------------------------------------
// DMP v11 and v9
// ---------------------------------------------------------------------------
const dmpOp = (i) => [
  // mul, tl, ar, dr, sl, rr, am, rs, dt, d2r, ssg
  1 + i,
  20 + i,
  31 - i,
  6 + i,
  7 + i,
  15 - i,
  i % 2,
  i % 4,
  i === 2 ? 1 : 3,
  4 + i,
  0,
]
{
  const body = [7, 6, 5, 1, ...dmpOp(0), ...dmpOp(1), ...dmpOp(2), ...dmpOp(3)]
  const v11 = new Uint8Array([0x0b, 0x02, 0x01, ...body])
  const v9 = new Uint8Array([0x09, 0x01, 0x00, ...body])
  const v8 = new Uint8Array([0x08, 0x01, 0x00, ...body])
  for (const [name, bytes] of [
    ['v11', v11],
    ['v9', v9],
    ['v8', v8],
  ]) {
    const inst = readDmp(bytes)
    assert.ok(inst, `DMP ${name} should parse`)
    assert.equal(inst.fms, 7, `${name} fms`)
    assert.equal(inst.fb, 6, `${name} fb`)
    assert.equal(inst.al, 5, `${name} al`)
    assert.equal(inst.ams, 1, `${name} ams`)
    for (let i = 0; i < 4; i++) {
      const op = inst.operators[i]
      assert.equal(op.mul, 1 + i, `${name} op${i} mul`)
      assert.equal(op.tl, 20 + i, `${name} op${i} tl`)
      assert.equal(op.am, i % 2, `${name} op${i} am`)
      assert.equal(op.d2, 4 + i, `${name} op${i} d2`)
    }
    assert.equal(inst.operators[0].det, 3, `${name} neutral dt stays 3`)
    assert.equal(inst.operators[2].det, 1, `${name} file dt 1 stays 1`)
  }
  // wrong system on v11 is rejected
  assert.equal(
    readDmp(new Uint8Array([0x0b, 0x07, 0x01, ...body])),
    null,
    'non-Genesis v11 rejected',
  )
  ok('DMP: v8/v9/v11 headers, field mapping, detune')

  // hardening: a truncated (or non-FM) file whose first byte is 0x07 must NOT
  // read undefineds into a non-null instrument — it must be rejected by length.
  assert.equal(readDmp(new Uint8Array([0x07])), null, 'truncated v7 rejected')
  assert.equal(
    readDmp(new Uint8Array([0x08, 0x01, 0x00, 1, 2, 3])),
    null,
    'truncated v8 body rejected',
  )
  ok('DMP: a truncated file is rejected, not read as garbage')

  // out-of-range bytes keep their low bits and each one is reported, never silently
  const badOp0 = [0xff, 0xff, ...dmpOp(0).slice(2, 8), 0x23, dmpOp(0)[9], 5]
  const badBody = [
    0xff,
    6,
    5,
    1,
    ...badOp0,
    ...dmpOp(1),
    ...dmpOp(2),
    ...dmpOp(3),
  ]
  const r = new ImportReport()
  const bad = readDmp(new Uint8Array([0x0b, 0x02, 0x01, ...badBody, 9, 9]), r)
  assert.equal(bad.fms, 0x07, 'fms masked to 3 bits')
  assert.equal(bad.operators[0].mul, 0x0f, 'mul masked to 4 bits')
  assert.equal(bad.operators[0].tl, 0x7f, 'tl masked to 7 bits')
  assert.equal(bad.operators[0].det, 3, 'DT1 from the low nibble')
  assert.deepEqual(r.notes, [
    '2 extra bytes after the instrument ignored',
    'FMS 255 is out of range (0..7), read as 7',
    'operator 1 DT2 2 is not supported by the YM2612 module and was dropped',
    'operator 1 SSG-EG 5 is not supported by the YM2612 module and was dropped',
    'operator 1 multiplier 255 is out of range (0..15), read as 15',
    'operator 1 level 255 is out of range (0..127), read as 127',
  ])
  ok(
    'DMP: out-of-range fields, DT2, SSG-EG and extra bytes are read and reported',
  )

  // what Furnace accepts and the old reader refused, and what it must refuse
  const why = (bytes) => {
    const q = new ImportReport()
    return readDmp(new Uint8Array(bytes), q) ? null : q.reason
  }
  assert.ok(
    readDmp(new Uint8Array([0x0a, 0x01, ...body])),
    'v10 has no third header byte',
  )
  assert.ok(
    readDmp(new Uint8Array([0x0b, 0x09, 0x01, ...body])),
    'v11 Neo Geo carries OPN FM data',
  )
  assert.ok(
    readDmp(new Uint8Array([0x09, 0x01, 0x01, ...body])),
    'at 51 bytes the operator-count byte is ignored',
  )
  assert.equal(
    why([0x07, 0x00, 0x00, ...body]),
    'a standard (non-FM) instrument',
    'v7 checks the mode too',
  )
  assert.equal(
    why([0x09, 0x01, 0x00, ...body, 0]),
    'a 2-operator instrument; the YM2612 needs 4',
  )
  assert.equal(
    why([0x0b, 0x08, 0x01, ...body]),
    'made for another chip (system 8), not the YM2612',
  )
  assert.equal(
    why([0x0c, 0x02, 0x01, ...body]),
    'DMP version 12 (this reads 7 to 11)',
  )
  assert.equal(why([]), 'an empty file')
  assert.equal(
    why([0x0b, 0x02, 0x01, ...body.slice(0, 20)]),
    'cut short: 23 of 51 bytes',
  )
  assert.equal(
    why([0x09, 0x01, 0x00, ...body.slice(0, 20)]),
    'cut short: 23 of 51 bytes',
    'short comes before the operator count',
  )
  assert.equal(
    why([0x09, 0x03, 0x00, ...body]),
    'an unknown instrument mode (3)',
  )
  ok(
    'DMP: v10, Neo Geo and the 51-byte count rule accepted; each refusal says why',
  )
}

// ---------------------------------------------------------------------------
// export/import round trip
// ---------------------------------------------------------------------------
{
  const inst = {
    al: 3,
    fb: 2,
    fms: 4,
    ams: 1,
    operators: [0, 1, 2, 3].map((i) => ({
      mul: 2 + i,
      tl: 30 + i,
      ar: 28 - i,
      d1: 3 + i,
      sl: 5 + i,
      rr: 12 - i,
      am: i % 2,
      rs: i % 4,
      det: [0, 3, 5, 6][i],
      d2: 6 + i,
    })),
  }
  const back = readDmp(new Uint8Array(writeDmp(inst)))
  assert.ok(back, 'exported DMP should re-import')
  assert.deepEqual(
    back,
    inst,
    'a library instrument must survive the export/import round trip exactly',
  )
  const seven = structuredClone(inst)
  seven.operators[2].det = 7
  assert.equal(
    writeDmp(seven)[7 + 2 * 11 + 8],
    7,
    'detune 7 is written as is: it means -0 to every reader',
  )
  assert.equal(
    readDmp(new Uint8Array(writeDmp(seven))).operators[2].det,
    3,
    'and reads back as 3',
  )
  ok('DMP writer: byte-exact round trip through readDmp')
}

// ---------------------------------------------------------------------------
// readInstrumentFile: the one dispatcher the library ✚ and the bank + share
// ---------------------------------------------------------------------------
{
  assert.equal(INSTRUMENT_FILE_ACCEPT, '.dmp,.fui,.tfi,.vgi')
  const tfi = new Uint8Array([
    2,
    5,
    ...tfiOp(0),
    ...tfiOp(1),
    ...tfiOp(2),
    ...tfiOp(3),
  ])
  const got = readInstrumentFile('My.Bass.TFI', tfi)
  assert.equal(
    got.name,
    'My.Bass',
    'only the extension is dropped, case-insensitively',
  )
  assert.deepEqual(got.instrument, readTfi(tfi), 'dispatches to the TFI reader')
  const dmp = writeDmp(got.instrument)
  assert.deepEqual(
    readInstrumentFile('x.dmp', new Uint8Array(dmp)).instrument,
    readDmp(new Uint8Array(dmp)),
  )
  // a valid TFI under another extension goes to that reader, which rejects it
  assert.throws(
    () => readInstrumentFile('x.dmp', tfi),
    /not a valid \.dmp instrument/,
  )
  assert.throws(
    () => readInstrumentFile('x.vgi', tfi.subarray(0, 10)),
    /not a valid \.vgi instrument/,
  )
  assert.throws(
    () => readInstrumentFile('x.fui', tfi),
    /not a valid \.fui instrument/,
  )
  assert.throws(
    () => readInstrumentFile('x.tfi', tfi.subarray(0, 41)),
    /not a valid \.tfi instrument/,
  )
  assert.throws(
    () => readInstrumentFile('patch.syx', tfi),
    /not an instrument file/,
  )
  assert.throws(
    () => readInstrumentFile('noext', tfi),
    /not an instrument file/,
  )
  ok(
    'readInstrumentFile: dispatch by extension, names kept, every rejection says why',
  )
}

// ---------------------------------------------------------------------------
// TFI / VGI: refusals and notes
// ---------------------------------------------------------------------------
{
  const tfi = [2, 5, ...tfiOp(0), ...tfiOp(1), ...tfiOp(2), ...tfiOp(3)]
  const r = new ImportReport()
  const withSsg = [...tfi]
  withSsg[2 + 9] = 9 // operator 1 SSG-EG
  withSsg[2 + 10 + 1] = 7 // operator 3 detune 7
  const inst = readTfi(new Uint8Array([...withSsg, 0]), r)
  assert.equal(inst.operators[1].det, 3, 'TFI detune 7 reads as 3')
  assert.deepEqual(r.notes, [
    '1 extra byte after the instrument ignored',
    'operator 1 SSG-EG 9 is not supported by the YM2612 module and was dropped',
  ])
  const q = new ImportReport()
  assert.equal(readTfi(new Uint8Array(tfi.slice(0, 30)), q), null)
  assert.equal(q.reason, 'cut short: 30 of 42 bytes')

  const v = new ImportReport()
  const vgi = [4, 3, 0xff, ...tfiOp(0), ...tfiOp(1), ...tfiOp(2), ...tfiOp(3)]
  vgi[3 + 5] = 0xe6 // AM + bits 5-6 + decay 6
  const vi = readVGI(new Uint8Array(vgi), v)
  assert.equal(vi.fms, 7)
  assert.equal(vi.ams, 3)
  assert.equal(vi.operators[0].am, 1)
  assert.equal(vi.operators[0].d1, 6)
  assert.deepEqual(v.notes, [
    'the FMS/AMS byte 255 has bits set outside %00AA0FFF; they were ignored',
    'operator 1 decay byte 230 has bits 5-6 set; they were ignored',
  ])
  ok(
    'TFI/VGI: detune 7, SSG-EG, stray bits and extra bytes noted; a short file refused with its size',
  )
}

// ---------------------------------------------------------------------------
// FUI: old (-Furnace instr.-) and new (FINS) layouts
// ---------------------------------------------------------------------------
const u16 = (v) => [v & 0xff, v >> 8]
const u32 = (v) => [
  v & 0xff,
  (v >> 8) & 0xff,
  (v >> 16) & 0xff,
  (v >> 24) & 0xff,
]
const legacyOp = (i, { enable = 1, ssg = 0, dt2 = 0 } = {}) => {
  const o = new Array(32).fill(0)
  // am, ar, dr, mult, rr, sl, tl, dt2, rs, dt, d2r, ssg ... enable at 20
  Object.assign(o, {
    0: i % 2,
    1: 31 - i,
    2: 6 + i,
    3: 1 + i,
    4: 15 - i,
    5: 7 + i,
    6: 20 + i,
    7: dt2,
    8: i % 4,
    9: i === 2 ? 7 : 3,
    10: 4 + i,
    11: ssg,
    20: enable,
  })
  return o
}
const legacyFui = (
  ops,
  { version = 120, type = 1, opCount = 4, cut = 0 } = {},
) => {
  const head = [
    ...new TextEncoder().encode('-Furnace instr.-'),
    ...u16(version),
    0,
    0,
    ...u32(0x18),
  ]
  const inst = [
    ...new TextEncoder().encode('INST'),
    ...u32(0),
    ...u16(version),
    type,
    0,
    ...new TextEncoder().encode('Bell'),
    0,
    5,
    6,
    7,
    1,
    opCount,
    0,
    0,
    0,
    ...ops.flat(),
  ]
  const all = [...head, ...inst]
  return new Uint8Array(all.slice(0, all.length - cut))
}
{
  const r = new ImportReport()
  const inst = readFui(
    legacyFui([
      legacyOp(0, { ssg: 9 }),
      legacyOp(1, { enable: 0 }),
      legacyOp(2, { dt2: 2 }),
      legacyOp(3),
    ]),
    r,
  )
  assert.equal(inst.al, 5)
  assert.equal(inst.fb, 6)
  assert.equal(inst.fms, 7)
  assert.equal(inst.ams, 1)
  assert.equal(inst.operators.length, 4, 'a disabled operator stays, muted')
  assert.equal(inst.operators[1].tl, 127)
  assert.equal(inst.operators[2].det, 3, 'legacy detune 7 reads as 3')
  assert.equal(inst.operators[0].mul, 1)
  assert.equal(inst.operators[3].d2, 7)
  assert.deepEqual(r.notes, [
    'operator 1 SSG-EG 9 is not supported by the YM2612 module and was dropped',
    'operator 3 is disabled in the file; it is muted (level 127)',
    'operator 2 DT2 2 is not supported by the YM2612 module and was dropped',
  ])
  const why = (bytes) => {
    const q = new ImportReport()
    return readFui(bytes, q) ? null : q.reason
  }
  const ops = [0, 1, 2, 3].map((i) => legacyOp(i))
  assert.equal(
    why(legacyFui(ops, { cut: 1 })),
    'cut short inside the FM data',
    'one byte short is refused, not read as undefined',
  )
  assert.equal(
    why(legacyFui(ops, { type: 33 })),
    'a type 33 instrument; only FM (OPN, type 1) fits the YM2612',
  )
  assert.equal(
    why(legacyFui(ops, { opCount: 2 })),
    'a 2-operator instrument; the YM2612 needs 4',
  )
  assert.ok(
    readFui(
      legacyFui([legacyOp(0, { enable: 0 }), ...ops.slice(1)], {
        version: 100,
      }),
    ),
    'before v114 there is no enable byte',
  )
  assert.equal(
    why(new TextEncoder().encode('-Furnace instr.-')),
    'its instrument block is missing',
  )
  ok(
    'FUI legacy: fields, a disabled operator muted, DT2/SSG-EG noted; truncation, type and 2-op refused',
  )
}
const finsOp = (i) => [
  ((i === 1 ? 7 : 3) << 4) | (1 + i),
  20 + i,
  ((i % 4) << 6) | (31 - i),
  ((i % 2) << 7) | (6 + i),
  4 + i,
  ((7 + i) << 4) | (15 - i),
  i === 3 ? 4 : 0,
  0,
]
const fins = ({
  version = 230,
  flags = 0xf4,
  b2 = (1 << 3) | 5,
  ops = [0, 1, 2, 3].map(finsOp),
  extra = [],
} = {}) => {
  const fm = [
    flags,
    (5 << 4) | 6,
    b2,
    0,
    ...(version >= 224 ? [0] : []),
    ...ops.flat(),
  ]
  return new Uint8Array([
    ...new TextEncoder().encode('FINS'),
    ...u16(version),
    ...u16(1),
    ...extra,
    0x46,
    0x4d,
    ...u16(fm.length),
    ...fm,
    0x45,
    0x4e,
  ])
}
{
  const r = new ImportReport()
  const inst = readFui(fins({ flags: 0xb4 }), r) // operator index 2 disabled
  assert.equal(inst.al, 5)
  assert.equal(inst.fb, 6)
  assert.equal(inst.fms, 5, 'FMS is 3 bits')
  assert.equal(inst.ams, 1)
  assert.equal(inst.operators.length, 4, 'a disabled operator stays, muted')
  assert.equal(inst.operators[2].tl, 127)
  assert.equal(inst.operators[1].det, 3, 'FINS detune 7 reads as 3')
  assert.equal(inst.operators[3].sl, 10)
  assert.deepEqual(r.notes, [
    'operator 2 is disabled in the file; it is muted (level 127)',
    'operator 4 SSG-EG 4 is not supported by the YM2612 module and was dropped',
  ])
  assert.equal(
    readFui(fins({ b2: (6 << 5) | 2, version: 200 })).fms,
    6,
    'before v251 the greater of FMS and FMS2',
  )
  assert.equal(
    readFui(fins({ b2: (1 << 5) | 2, version: 260 })).fms,
    2,
    'from v251 bit 5 is not FMS',
  )
  assert.equal(
    readFui(fins({ version: 200 })).operators[0].mul,
    1,
    'no Block byte before v224',
  )
  const why = (bytes) => {
    const q = new ImportReport()
    return readFui(bytes, q) ? null : q.reason
  }
  assert.equal(
    why(fins({ flags: 0xf2 })),
    'a 2-operator instrument; the YM2612 needs 4',
  )
  assert.equal(why(fins().subarray(0, 20)), 'cut short inside a block')
  assert.equal(
    why(
      new Uint8Array([
        ...new TextEncoder().encode('FINS'),
        ...u16(230),
        ...u16(1),
        0x45,
        0x4e,
      ]),
    ),
    'it has no FM data',
  )
  assert.equal(
    why(new Uint8Array([...new TextEncoder().encode('FINS'), 0])),
    'cut short in the header',
  )
  assert.equal(
    why(new TextEncoder().encode('garbage')),
    'not a Furnace instrument (no -Furnace instr.- or FINS header)',
  )
  ok(
    'FUI FINS: 3-bit FMS, FMS2 by version, a disabled operator muted, SSG-EG noted; every refusal says why',
  )
}

// ---------------------------------------------------------------------------
// readInstrumentFile: the range guard behind every reader
// ---------------------------------------------------------------------------
{
  const tfi = new Uint8Array([
    2,
    5,
    ...tfiOp(0),
    ...tfiOp(1),
    ...tfiOp(2),
    ...tfiOp(3),
    1,
  ])
  const got = readInstrumentFile('a.tfi', tfi)
  assert.deepEqual(got.notes, ['1 extra byte after the instrument ignored'])
  assert.throws(
    () => readInstrumentFile('a.tfi', tfi.subarray(0, 10)),
    /a\.tfi: not a valid \.tfi instrument: cut short: 10 of 42 bytes/,
  )
  assert.throws(
    () => readInstrumentFile('x.vgi', new Uint8Array(43).fill(0xff)),
    /x\.vgi: \d+ values don't fit; this does not look like a \.vgi instrument/,
  )
  const nine = new Uint8Array([
    9,
    9,
    ...tfiOp(0),
    ...tfiOp(1),
    ...tfiOp(2),
    ...tfiOp(3),
  ])
  for (let i = 0; i < 7; i++) nine[2 + 10 * (i % 4) + 2 + (i >> 2)] = 0xff // 7 more out-of-range bytes
  assert.throws(() => readInstrumentFile('n.tfi', nine), /9 values don't fit/)
  nine[2 + 2] = 1
  assert.equal(
    readInstrumentFile('n.tfi', nine).notes.length,
    8,
    'eight losses still import, each one noted',
  )
  ok(
    'readInstrumentFile: notes come back with the instrument; a refusal names the file and the reason',
  )
}

console.log(`\n== RESULT: ${passed} groups passed ==`)
