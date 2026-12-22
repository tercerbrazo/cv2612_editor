// User banks built from instruments that came in through every file format, links and the
// editor's own extremes: shared by test-bank-e2e.mjs and the firmware's fixture generator.
import { readFileSync } from 'node:fs'
import { imageFromHex, versionKey } from '../src/flasher/firmwareCatalog.ts'
import { BANK_CAPACITY } from '../src/utils/defaultBank.gen.ts'
import {
  defaultBankIds,
  factoryLibrary,
  INIT_INSTRUMENT_ID,
} from '../src/utils/persist.ts'
import { readInstrumentFile } from '../src/utils/readInstrumentFile.ts'
import {
  decodeInstrumentLink,
  encodeInstrumentLink,
} from '../src/utils/shareLink.ts'
import { FACTORY_SOUNDS } from './factory-bank.mjs'
import {
  randomFurnace,
  rng,
  writeDmpFile,
  writeFuiNew,
  writeFuiOld,
  writeTfi,
  writeVgi,
} from './furnace-oracle.mjs'

const read = (p) => readFileSync(new URL(p, import.meta.url), 'utf8')

const factory = FACTORY_SOUNDS
export const library = factoryLibrary(factory)
export const defaultIds = defaultBankIds(library)
const init = library[INIT_INSTRUMENT_ID].instrument

// the newest shipped firmware: the image a user's bank goes into
const manifest = JSON.parse(read('../public/firmware/manifest.json'))
export const firmware = manifest.firmwares.reduce((a, b) =>
  versionKey(b.version) > versionKey(a.version) ? b : a,
)
export const baseImage = () =>
  imageFromHex(read(`../public/firmware/${firmware.file}`))
export const bootImageText = () => read('../public/firmware/bootloader.hex')

const op = (v) => ({
  mul: v,
  det: v,
  tl: v,
  ar: v,
  rs: v,
  d1: v,
  am: v,
  d2: v,
  rr: v,
  sl: v,
  ssg: v,
})
const top = {
  mul: 15,
  det: 7,
  tl: 127,
  ar: 31,
  rs: 3,
  d1: 31,
  am: 1,
  d2: 31,
  rr: 15,
  sl: 15,
  ssg: 15,
}
const rnd = rng(2612)
const FILES = [
  ['tfi', writeTfi],
  ['vgi', writeVgi],
  ['dmp', (f) => writeDmpFile(f)],
  ['dmp', (f) => writeDmpFile(f, { version: 9 })],
  ['fui', (f) => writeFuiOld(f)],
  ['fui', (f) => writeFuiNew(f)],
]
const mine = []
const add = (name, instrument) => {
  const id = `u-${mine.length}`
  mine.push({ id, name, system: false, instrument })
  return id
}
for (const [i, [ext, write]] of FILES.entries()) {
  const r = readInstrumentFile(
    `File ${i}.${ext}`,
    write(randomFurnace(rnd, { extras: true })),
  )
  add(`${r.name} (${ext})`, r.instrument)
}
add('Zero ✓ 日本語 🎹', {
  al: 0,
  fb: 0,
  fms: 0,
  ams: 0,
  operators: [op(0), op(0), op(0), op(0)],
})
add('Top', { al: 7, fb: 7, fms: 7, ams: 3, operators: [top, top, top, top] })
// the longest name the library takes
add('x'.repeat(60), { ...init, al: 5 })
{
  const linked = decodeInstrumentLink(
    encodeInstrumentLink('Linked ✓', mine[1].instrument),
  )
  add(linked.name, { ...linked.instrument, fb: (linked.instrument.fb + 3) % 8 })
}
export const userLibrary = {
  ...library,
  ...Object.fromEntries(mine.map((e) => [e.id, e])),
}
export const userIds = mine.map((e) => e.id)

// size and overrides, as BankPanel keeps them; 'gone' is an instrument deleted from the library
const spread = (size, step) =>
  Object.fromEntries(
    userIds.map((id, k) => [(k * step) % Math.max(size, 1), id]),
  )
export const BANK_CASES = [
  ['shipped', { size: defaultIds.length, overrides: {} }],
  ['empty', { size: 0, overrides: { 0: userIds[0] } }],
  ['one', { size: 1, overrides: { 0: userIds[7] } }],
  ['seven, one gone', { size: 7, overrides: { ...spread(7, 1), 3: 'gone' } }],
  ['full', { size: BANK_CAPACITY, overrides: spread(BANK_CAPACITY, 4) }],
  [
    'shipped size, all mine',
    { size: defaultIds.length, overrides: spread(defaultIds.length, 3) },
  ],
  [
    'Init on a slot',
    {
      size: BANK_CAPACITY,
      overrides: { 1: userIds[8], 5: INIT_INSTRUMENT_ID },
    },
  ],
  [
    'shrunk with overrides past it',
    { size: 3, overrides: { 2: userIds[2], 5: userIds[3], 40: userIds[4] } },
  ],
]

// what each dial position must hold: the override if its instrument exists, else the shipped one, else Init
export const expectedSlots = (bank) =>
  Array.from({ length: bank.size }, (_, s) => {
    const own = bank.overrides[s]
    const id =
      own !== undefined && userLibrary[own]
        ? own
        : (defaultIds[s] ?? INIT_INSTRUMENT_ID)
    return userLibrary[id]
  })
