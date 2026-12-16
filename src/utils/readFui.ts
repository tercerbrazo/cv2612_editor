import { ImportReport, OP_NAMES } from './importReport.ts'

// Furnace instrument, old (-Furnace instr.-) and new (FINS) layouts, as Furnace reads them:
// https://github.com/tildearrow/furnace/blob/master/papers/newIns.md and papers/oldIns.md
const readU16 = (d: Uint8Array, o: number) => d[o] | (d[o + 1] << 8)
const readU32 = (d: Uint8Array, o: number) =>
  (d[o] | (d[o + 1] << 8) | (d[o + 2] << 16) | (d[o + 3] << 24)) >>> 0

const enc = new TextEncoder()
const MAGIC_LEGACY = enc.encode('-Furnace instr.-')
const MAGIC_FINS = enc.encode('FINS')
const MAGIC_INST = enc.encode('INST')
const CODE_FM = 0x4d46 // 'FM'
const CODE_EN = 0x4e45 // 'EN'
const TYPE_OPN = 1
const MUTED_TL = 127 // Furnace mutes a disabled operator rather than dropping it

const matchBytes = (data: Uint8Array, offset: number, magic: Uint8Array) =>
  offset + magic.length <= data.length &&
  magic.every((b, i) => data[offset + i] === b)

const readFuiLegacy = (
  data: Uint8Array,
  r: ImportReport,
): Instrument | null => {
  let pos = data.length >= 0x18 ? readU32(data, 0x14) : data.length
  if (!matchBytes(data, pos, MAGIC_INST))
    return r.reject('its instrument block is missing')
  // Furnace takes the version from the file header; the block's own is ignored
  const version = readU16(data, MAGIC_LEGACY.length)
  pos += 4 + 4 + 2 // "INST", block size, block version
  const type = data[pos]
  if (type !== TYPE_OPN)
    return r.reject(
      `a type ${type} instrument; only FM (OPN, type 1) fits the YM2612`,
    )
  pos += 2 // type, reserved
  while (pos < data.length && data[pos] !== 0) pos++ // name
  pos++
  if (pos + 8 + 4 * 32 > data.length)
    return r.reject('cut short inside the FM data')

  const al = r.field('algorithm', data[pos], 3)
  const fb = r.field('feedback', data[pos + 1], 3)
  const fms = r.field('FMS', data[pos + 2], 3)
  const ams = r.field('AMS', data[pos + 3], 2)
  if (data[pos + 4] !== 4)
    return r.reject(
      `a ${data[pos + 4]}-operator instrument; the YM2612 needs 4`,
    )
  pos += 8

  const operators: Operator[] = OP_NAMES.map((name, i) => {
    const o = pos + i * 32
    r.unsupported(name, 'DT2', data[o + 7])
    r.unsupported(name, 'SSG-EG', data[o + 11])
    const enabled = version < 114 || data[o + 20] !== 0
    if (!enabled)
      r.note(`${name} is disabled in the file; it is muted (level ${MUTED_TL})`)
    return {
      am: r.field(`${name} AM`, data[o + 0], 1),
      ar: r.field(`${name} attack`, data[o + 1], 5),
      d1: r.field(`${name} decay`, data[o + 2], 5),
      mul: r.field(`${name} multiplier`, data[o + 3], 4),
      rr: r.field(`${name} release`, data[o + 4], 4),
      sl: r.field(`${name} sustain level`, data[o + 5], 4),
      tl: enabled ? r.field(`${name} level`, data[o + 6], 7) : MUTED_TL,
      rs: r.field(`${name} rate scaling`, data[o + 8], 2),
      det: r.detune(name, data[o + 9]),
      d2: r.field(`${name} decay 2`, data[o + 10], 5),
    }
  })
  return { al, fb, fms, ams, operators } as Instrument
}

const parseFMBlock = (
  d: Uint8Array,
  version: number,
  r: ImportReport,
): Instrument | null => {
  const flags = d[0]
  if ((flags & 0x0f) !== 4)
    return r.reject(`a ${flags & 0x0f}-operator instrument; the YM2612 needs 4`)
  const base = version >= 224 ? 5 : 4
  if (d.length < base + 4 * 8) return r.reject('cut short inside the FM data')

  const al = (d[1] >> 4) & 0x07
  const fb = d[1] & 0x07
  let fms = d[2] & 0x07
  let ams = (d[2] >> 3) & 0x03
  // before version 251 a second FMS (bits 5-7) and AMS (next byte, bits 6-7); Furnace keeps the greater
  if (version < 251) {
    fms = Math.max(fms, (d[2] >> 5) & 0x07)
    ams = Math.max(ams, (d[3] >> 6) & 0x03)
  }

  const operators: Operator[] = OP_NAMES.map((name, i) => {
    const o = base + i * 8
    const enabled = ((flags >> (4 + i)) & 1) === 1
    if (!enabled)
      r.note(`${name} is disabled in the file; it is muted (level ${MUTED_TL})`)
    r.unsupported(name, 'SSG-EG', d[o + 6] & 0x0f)
    r.unsupported(name, 'DT2', (d[o + 7] >> 3) & 0x03)
    return {
      det: r.detune(name, (d[o] >> 4) & 0x07),
      mul: d[o] & 0x0f,
      tl: enabled ? d[o + 1] & 0x7f : MUTED_TL,
      rs: (d[o + 2] >> 6) & 0x03,
      ar: d[o + 2] & 0x1f,
      am: (d[o + 3] >> 7) & 0x01,
      d1: d[o + 3] & 0x1f,
      d2: d[o + 4] & 0x1f,
      sl: (d[o + 5] >> 4) & 0x0f,
      rr: d[o + 5] & 0x0f,
    }
  })
  return { al, fb, fms, ams, operators } as Instrument
}

const readFuiNew = (data: Uint8Array, r: ImportReport): Instrument | null => {
  if (data.length < 8) return r.reject('cut short in the header')
  const version = readU16(data, 4)
  const type = readU16(data, 6)
  if (type !== TYPE_OPN)
    return r.reject(
      `a type ${type} instrument; only FM (OPN, type 1) fits the YM2612`,
    )
  for (let pos = 8; pos + 2 <= data.length; ) {
    const code = readU16(data, pos)
    if (code === CODE_EN) break
    if (pos + 4 > data.length) return r.reject('cut short in a block header')
    const len = readU16(data, pos + 2)
    pos += 4
    if (pos + len > data.length) return r.reject('cut short inside a block')
    if (code === CODE_FM)
      return parseFMBlock(data.subarray(pos, pos + len), version, r)
    pos += len
  }
  return r.reject('it has no FM data')
}

const readFui = (
  data: Uint8Array,
  r = new ImportReport(),
): Instrument | null => {
  if (matchBytes(data, 0, MAGIC_LEGACY)) return readFuiLegacy(data, r)
  if (matchBytes(data, 0, MAGIC_FINS)) return readFuiNew(data, r)
  return r.reject(
    'not a Furnace instrument (no -Furnace instr.- or FINS header)',
  )
}

export { readFui }
