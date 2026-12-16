// Local corpus check: readers vs Furnace's reading (furnace-oracle.mjs), plus round trips.
// CV2612_CORPUS=dir[:dir...] node --experimental-transform-types scripts/corpus-instruments.mjs
import { readdirSync, readFileSync, statSync } from 'node:fs'
import { extname, join } from 'node:path'
import { channelWrites } from '../src/audio/ym2612.js'
import { decodePatchChannel } from '../src/monitor/frames.ts'
import { CHANNEL_T_LEN, encodeChannel } from '../src/utils/channelBytes.ts'
import { readInstrumentFile } from '../src/utils/readInstrumentFile.ts'
import {
  decodeInstrumentLink,
  encodeInstrumentLink,
} from '../src/utils/shareLink.ts'
import { writeDmp } from '../src/utils/writeDmp.ts'
import { chipBytes, FURNACE } from './furnace-oracle.mjs'
import { expectedNotes } from './instrument-notes.mjs'

const roots = (process.env.CV2612_CORPUS ?? '').split(':').filter(Boolean)
if (!roots.length) {
  console.error(
    'CV2612_CORPUS is unset: give the corpus folder(s), ":"-separated',
  )
  process.exit(2)
}

const EXTS = new Set(['.dmp', '.tfi', '.vgi', '.fui'])
const files = []
let skipped = 0
const walk = (p) => {
  const st = statSync(p)
  if (st.isDirectory()) for (const e of readdirSync(p)) walk(join(p, e))
  else if (EXTS.has(extname(p).toLowerCase())) files.push(p)
  else skipped++
}
for (const r of roots) walk(r)
if (!files.length) {
  console.error(`no instrument files under ${roots.join(', ')}`)
  process.exit(2)
}

// the instrument's sound as YM2612 bytes: one channel's registers in write order
const regsOf = (inst) => channelWrites({ ...inst }, 0).map((w) => w[2])
const furnaceRegs = (f) => {
  const { ch, ops } = chipBytes(f)
  // DT1 4 is -0: the same pitch as 0, which the editor writes for it
  const heard = ops.map(([dm, ...rest]) => [
    (dm & 0x70) === 0x40 ? dm & 0x0f : dm,
    ...rest,
  ])
  return [...heard.flat(), ch[0], 0xc0 | ch[1]]
}

// key order is not part of an instrument
const canon = (v) =>
  JSON.stringify(v, (_, x) =>
    x && typeof x === 'object' && !Array.isArray(x)
      ? Object.fromEntries(
          Object.entries(x).sort(([a], [b]) => (a < b ? -1 : 1)),
        )
      : x,
  )
let cutNames = 0
const tally = {}
const problems = []
const fail = (file, what) => problems.push(`${file}: ${what}`)
const bump = (ext, k) => {
  tally[ext] ??= {
    files: 0,
    accepted: 0,
    withNotes: 0,
    refused: 0,
    reasons: {},
  }
  tally[ext][k]++
}

for (const path of files) {
  const ext = extname(path).slice(1).toLowerCase()
  const data = new Uint8Array(readFileSync(path))
  const name = path.slice(path.lastIndexOf('/') + 1)
  bump(ext, 'files')
  const theirs = FURNACE[ext](data)
  let mine
  try {
    mine = readInstrumentFile(name, data)
  } catch (e) {
    const why = String(e.message)
      .replace(/^.*?: /, '')
      .replace(/\d+/g, 'N')
    bump(ext, 'refused')
    tally[ext].reasons[why] = (tally[ext].reasons[why] ?? 0) + 1
    if (!theirs.refused && !/does not look like/.test(e.message))
      tally[ext].reasons[`  (Furnace reads it) ${why}`] =
        (tally[ext].reasons[`  (Furnace reads it) ${why}`] ?? 0) + 1
    continue
  }
  bump(ext, 'accepted')
  if (mine.notes.length) bump(ext, 'withNotes')
  if (theirs.refused) {
    fail(path, `the editor reads it, Furnace refuses (${theirs.refused})`)
    continue
  }
  // the same sound on the chip as Furnace plays
  const a = regsOf(mine.instrument)
  const b = furnaceRegs(theirs)
  if (a.join() !== b.join())
    fail(
      path,
      `registers differ from Furnace's:\n   editor  ${a}\n   furnace ${b}`,
    )
  // every loss told: the notes counted another way
  const want = expectedNotes(ext, data, theirs)
  if (want !== mine.notes.length)
    fail(
      path,
      `${mine.notes.length} notes, ${want} losses:\n   ${mine.notes.join('\n   ')}`,
    )
  // round trips, exact
  const dmp = readInstrumentFile(
    'x.dmp',
    Uint8Array.from(writeDmp(mine.instrument)),
  )
  if (canon(dmp.instrument) !== canon(mine.instrument) || dmp.notes.length)
    fail(path, 'export .dmp -> import changed it')
  const link = decodeInstrumentLink(
    encodeInstrumentLink(mine.name, mine.instrument),
  )
  if (canon(link.instrument) !== canon(mine.instrument))
    fail(path, 'instrument link changed it')
  // a link carries 60 characters of the name, by design
  if (link.name !== [...mine.name.trim()].slice(0, 60).join('').trim())
    fail(path, `link name ${mine.name} -> ${link.name}`)
  if (link.name !== mine.name) cutNames++
  const bytes = encodeChannel(mine.instrument, 3)
  const back = decodePatchChannel(Uint8Array.from(bytes))
  if (
    bytes.length !== CHANNEL_T_LEN ||
    back.al !== mine.instrument.al ||
    back.lr !== 3
  )
    fail(path, 'bank bytes do not decode back')
  for (const [o, op] of back.ops.entries())
    for (const [k, v] of Object.entries(op))
      if (mine.instrument.operators[o][k] !== v)
        fail(
          path,
          `bank bytes op${o}.${k}: ${mine.instrument.operators[o][k]} -> ${v}`,
        )
}

for (const [ext, t] of Object.entries(tally)) {
  console.log(
    `.${ext}: ${t.files} files, ${t.accepted} accepted (${t.withNotes} with notes), ${t.refused} refused`,
  )
  for (const [why, n] of Object.entries(t.reasons).sort((x, y) => y[1] - x[1]))
    console.log(`    ${n} x ${why}`)
}
console.log(
  `${cutNames} names longer than a link carries (cut to 60 characters)`,
)
console.log(`${skipped} other files skipped (not .dmp/.tfi/.vgi/.fui)`)
const counted = Object.values(tally).reduce(
  (n, t) => n + t.accepted + t.refused,
  0,
)
if (counted !== files.length)
  problems.push(`${files.length} files, ${counted} counted`)
for (const p of problems.slice(0, 40)) console.log(`FAIL ${p}`)
if (problems.length > 40) console.log(`... ${problems.length - 40} more`)
console.log(`${files.length} files, ${problems.length} problems`)
process.exit(problems.length ? 1 : 0)
