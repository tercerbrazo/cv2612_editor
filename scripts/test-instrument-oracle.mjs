// The readers vs Furnace's reading (furnace-oracle.mjs) on synthetic files: the same chip
// bytes, and one note per thing the file loses.
import assert from 'node:assert/strict'
import { channelWrites } from '../src/audio/ym2612.js'
import { readInstrumentFile } from '../src/utils/readInstrumentFile.ts'
import {
  chipBytes,
  FURNACE,
  randomFurnace,
  rng,
  writeDmpFile,
  writeFuiNew,
  writeFuiOld,
  writeTfi,
  writeVgi,
} from './furnace-oracle.mjs'
import { expectedNotes } from './instrument-notes.mjs'

let groups = 0
const ok = (what) => {
  groups++
  console.log(`ok - ${what}`)
}

const editorRegs = (inst) => channelWrites({ ...inst }, 0).map((w) => w[2])
// DT1 4 is -0, the pitch of 0, which the editor writes for it
const furnaceRegs = (f) => {
  const { ch, ops } = chipBytes(f)
  const heard = ops.map(([dm, ...r]) => [
    (dm & 0x70) === 0x40 ? dm & 0x0f : dm,
    ...r,
  ])
  return [...heard.flat(), ch[0], 0xc0 | ch[1]]
}

// one file through both readings: same registers, notes = losses, or refused by both
function agree(ext, data, label) {
  const theirs = FURNACE[ext](data)
  let mine
  try {
    mine = readInstrumentFile(`t.${ext}`, data)
  } catch (e) {
    const losses = theirs.refused ? 0 : expectedNotes(ext, data, theirs)
    assert.ok(
      theirs.refused || losses > 8,
      `${label}: the editor refuses what Furnace reads (${losses} losses): ${e.message}`,
    )
    return 'refused'
  }
  assert.ok(!theirs.refused, `${label}: Furnace refuses (${theirs.refused})`)
  assert.deepEqual(
    editorRegs(mine.instrument),
    furnaceRegs(theirs),
    `${label}: registers differ from Furnace's`,
  )
  assert.equal(
    mine.notes.length,
    expectedNotes(ext, data, theirs),
    `${label}: notes ${JSON.stringify(mine.notes)}`,
  )
  return mine.notes.length ? 'notes' : 'clean'
}

const WRITERS = {
  tfi: (f) => writeTfi(f),
  vgi: (f) => writeVgi(f),
  'dmp v11': (f) => writeDmpFile(f),
  'dmp v11 Neo Geo': (f) => writeDmpFile(f, { sys: 9 }),
  'dmp v10': (f) => writeDmpFile(f, { version: 10 }),
  'dmp v9': (f) => writeDmpFile(f, { version: 9 }),
  'dmp v8': (f) => writeDmpFile(f, { version: 8 }),
  'fui legacy': (f) => writeFuiOld(f),
  'fui legacy pre-114': (f) => writeFuiOld(f, { version: 100 }),
  'fui FINS': (f) => writeFuiNew(f),
  'fui FINS pre-224': (f) => writeFuiNew(f, { version: 200 }),
}
const extOf = (k) => k.slice(0, 3)
const N = 600

// in-range instruments: read clean, exactly Furnace's sound
{
  const rnd = rng(1)
  for (const [kind, write] of Object.entries(WRITERS))
    for (let i = 0; i < N; i++) {
      const f = randomFurnace(rnd)
      assert.equal(agree(extOf(kind), write(f), `${kind} #${i}`), 'clean')
    }
  ok(
    `${N} in-range instruments per layout (${Object.keys(WRITERS).length} layouts) read clean, as Furnace plays them`,
  )
}

// SSG-EG kept; DT2 and disabled operators: the same sound, a note each
{
  const rnd = rng(2)
  const tally = { clean: 0, notes: 0, refused: 0 }
  for (const [kind, write] of Object.entries(WRITERS))
    for (let i = 0; i < N; i++)
      tally[
        agree(
          extOf(kind),
          write(randomFurnace(rnd, { extras: true })),
          `${kind} extras #${i}`,
        )
      ]++
  assert.ok(tally.notes > N, `only ${tally.notes} files with notes`)
  ok(
    `extras: ${tally.clean} clean, ${tally.notes} with notes, ${tally.refused} refused, all agreeing with Furnace`,
  )
}

// bytes past each field's width (TFI/VGI/DMP/legacy FUI carry whole bytes): masked and told
{
  const rnd = rng(3)
  const tally = { clean: 0, notes: 0, refused: 0 }
  for (const [kind, write] of Object.entries(WRITERS))
    for (let i = 0; i < N; i++)
      tally[
        agree(
          extOf(kind),
          write(randomFurnace(rnd, { wide: rnd() * 0.3 })),
          `${kind} wide #${i}`,
        )
      ]++
  assert.ok(tally.refused > 0 && tally.notes > 0, JSON.stringify(tally))
  ok(
    `wide bytes: ${tally.clean} clean, ${tally.notes} with notes, ${tally.refused} refused as noise (over 8 losses)`,
  )
}

// Furnace before version 251 kept a second FMS and AMS in the FM block and plays the greater one
{
  const rnd = rng(4)
  for (let i = 0; i < N; i++) {
    const f = randomFurnace(rnd)
    const fms2 = Math.floor(rnd() * 8)
    const ams2 = Math.floor(rnd() * 4)
    for (const version of [228, 250, 251])
      agree(
        'fui',
        writeFuiNew(f, { version, fms2, ams2 }),
        `FINS v${version} fms2 ${fms2} ams2 ${ams2}`,
      )
  }
  ok(
    `FINS before 251: the greater of the two FMS and of the two AMS, as Furnace plays it (${N} x 3 versions)`,
  )
}

// a legacy .fui's version is the file header's (operator enable arrived in 114), not the block's
{
  const rnd = rng(6)
  let disabled = 0
  for (let i = 0; i < N; i++) {
    const f = randomFurnace(rnd, { extras: true })
    disabled += f.ops.filter((o) => !o.enable).length
    for (const [version, blockVersion] of [
      [120, 100],
      [100, 120],
    ])
      agree(
        'fui',
        writeFuiOld(f, { version, blockVersion }),
        `legacy header v${version}, block v${blockVersion}`,
      )
  }
  assert.ok(disabled > N / 4, `only ${disabled} disabled operators drawn`)
  ok(
    `legacy .fui: the header's version decides operator enable (${disabled} disabled operators)`,
  )
}

// trailing bytes and cuts at every length
{
  const rnd = rng(5)
  let cuts = 0
  for (const [kind, write] of Object.entries(WRITERS)) {
    const full = write(randomFurnace(rnd))
    for (let n = 0; n <= full.length; n++, cuts++)
      agree(extOf(kind), full.subarray(0, n), `${kind} cut to ${n}`)
    if (extOf(kind) !== 'fui')
      agree(extOf(kind), Uint8Array.from([...full, 0, 1]), `${kind} + 2 bytes`)
  }
  ok(
    `${cuts} truncations and the trailing bytes: both readings agree on every one`,
  )
}

console.log(`instrument-oracle: ${groups} groups passed`)
