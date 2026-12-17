// Editable instrument bank: the editor writes a user's bank into a firmware image behind
// the firmware's bank header. Run: node --experimental-transform-types scripts/test-bank.mjs
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import {
  BANK_LR,
  bankBytes,
  bankIds,
  bankSummary,
  findBank,
  readBank,
  userBankInstruments,
  withBank,
  withUserBank,
} from '../src/flasher/bank.ts'
import { imageFromHex } from '../src/flasher/firmwareCatalog.ts'
import {
  parseOnModule,
  pendingSlots,
  recordFlash,
  toHex,
} from '../src/flasher/onModule.ts'
import { decodePatchChannel } from '../src/monitor/frames.ts'
import {
  BANK_HEADER_LEN,
  BANK_MAGIC,
  BOOT_START,
} from '../src/utils/bootProtocol.gen.ts'
import { CHANNEL_T_LEN, encodeChannel } from '../src/utils/channelBytes.ts'
import { BANK_CAPACITY, DEFAULT_BANK } from '../src/utils/defaultBank.gen.ts'
import { parseIntelHex } from '../src/utils/ispFlasher.ts'
import { memToFrames } from '../src/utils/midiFlasher.ts'
import {
  defaultBankIds,
  factoryLibrary,
  INIT_INSTRUMENT_ID,
  restoreState,
} from '../src/utils/persist.ts'
import { FACTORY_SOUNDS } from './factory-bank.mjs'

const read = (p) => readFileSync(new URL(p, import.meta.url), 'utf8')
let groups = 0
const ok = (what) => {
  groups++
  console.log(`ok - ${what}`)
}

const factory = FACTORY_SOUNDS
const library = factoryLibrary(factory)
const ids = defaultBankIds(library)
const shipped = ids.map((id) => library[id].instrument)
const manifest = JSON.parse(read('../public/firmware/manifest.json'))
const withHeader = manifest.firmwares.filter((f) => {
  try {
    findBank(parseIntelHex(read(`../public/firmware/${f.file}`)).mem)
    return true
  } catch {
    return false
  }
})
assert.ok(
  withHeader.length >= 1,
  `no shipped firmware carries the bank header (${manifest.firmwares.map((f) => f.id)})`,
)
const image = () => {
  const { mem } = parseIntelHex(
    read(`../public/firmware/${withHeader[0].file}`),
  )
  return { mem, appBytes: 0, hasBootloader: false }
}
const bytesOf = (inst) => Uint8Array.from(encodeChannel(inst, BANK_LR))
function user(size, overrides = {}) {
  return { size, overrides, name: '', file: '' }
}

// the firmware's shipped dial, encoded by the editor, is byte for byte what the build put behind the header
{
  assert.equal(DEFAULT_BANK.length, 42)
  assert.equal(
    factory.length,
    70,
    'the library keeps every factory instrument, the one left off the dial included',
  )
  assert.ok(
    !DEFAULT_BANK.includes('Chimes C') && library.sys_chimes_c,
    'Chimes C: in the library, off the dial',
  )
  const { capacity } = findBank(image().mem)
  assert.equal(capacity, BANK_CAPACITY)
  const bank = readBank(image().mem)
  assert.equal(
    bank.length,
    DEFAULT_BANK.length,
    `firmware bank has ${bank.length} slots, DEFAULT_BANK ${DEFAULT_BANK.length}`,
  )
  for (const [i, inst] of shipped.entries())
    assert.deepEqual(bank[i], bytesOf(inst), `slot ${i} (${DEFAULT_BANK[i]})`)
  const { [ids[3]]: _, ...without } = library
  assert.throws(
    () => defaultBankIds(without),
    new RegExp(`lacks: ${DEFAULT_BANK[3]}`),
    'a name the library lacks is an error, not Init',
  )
  ok(
    `${withHeader[0].id}: the ${bank.length} shipped instruments (room for ${capacity}) match the editor's encoding byte for byte`,
  )
}

// encodeChannel is the exact inverse of the monitor's decoder
{
  for (const inst of factory) {
    const d = decodePatchChannel(bytesOf(inst))
    for (const k of ['al', 'fb', 'fms', 'ams'])
      assert.equal(d[k], inst[k], `${inst.name}.${k}`)
    assert.equal(d.lr, BANK_LR)
    for (const [o, op] of d.ops.entries())
      for (const [k, v] of Object.entries(op))
        assert.equal(v, inst.operators[o][k], `${inst.name} op${o}.${k}`)
  }
  assert.throws(
    () =>
      encodeChannel(
        { ...factory[0], operators: factory[0].operators.slice(0, 3) },
        3,
      ),
    /channel_t is 26/,
  )
  ok(
    `encodeChannel round-trips through decodePatchChannel for all ${factory.length} library instruments`,
  )
}

// an image is refused, never guessed at
{
  const img = image()
  const { data } = findBank(img.mem)
  const head = data - BANK_HEADER_LEN
  const variant = (edit) => {
    const mem = img.mem.slice()
    edit(mem)
    return mem
  }
  const magic = [0, 8, 16, 24].map((s) => (BANK_MAGIC >>> s) & 0xff)
  const cases = {
    'no header (older firmware)': [
      variant((m) => m.fill(0, head, head + 4)),
      /no editable bank/,
    ],
    'header twice': [
      variant((m) =>
        m.set([...magic, m[head + 4], m[head + 5], m[head + 6]], 0x100),
      ),
      /appears 2 times/,
    ],
    'another instrument size': [
      variant((m) => (m[head + 6] = 27)),
      /27-byte instruments/,
    ],
    'more instruments than room': [
      variant((m) => (m[head + 4] = m[head + 5] + 1)),
      /says 43 instruments in room for 42/,
    ],
    'bank running past the app area': [
      variant((m) => {
        m.fill(0, head, head + 4)
        m.set([...magic, 1, 42, CHANNEL_T_LEN], BOOT_START - 200)
      }),
      /past the app area/,
    ],
  }
  for (const [what, [mem, why]] of Object.entries(cases))
    assert.throws(() => findBank(mem), why, what)
  assert.throws(
    () => withBank(img, factory.slice(0, 43)),
    /holds up to 42 instruments, your bank has 43/,
  )
  ok(
    `findBank refuses ${Object.keys(cases).length} malformed images; withBank refuses a bank larger than the room`,
  )
}

// writing a bank touches only the count byte and the reserved room; a smaller bank leaves the rest zero
{
  const img = image()
  const { data, capacity } = findBank(img.mem)
  for (const bank of [[...shipped].reverse(), shipped.slice(0, 5), []]) {
    const out = withBank(img, bank)
    assert.notEqual(out.mem, img.mem, 'the source image is not modified')
    for (let a = 0; a < img.mem.length; a++)
      if (
        a !== data - BANK_HEADER_LEN + 4 &&
        (a < data || a >= data + capacity * CHANNEL_T_LEN)
      )
        assert.equal(
          out.mem[a],
          img.mem[a],
          `byte 0x${a.toString(16)} outside the bank changed`,
        )
    const back = readBank(out.mem)
    assert.equal(back.length, bank.length)
    for (const [i, b] of back.entries())
      assert.deepEqual(b, bytesOf(bank[i]), `slot ${i}`)
    assert.ok(
      out.mem
        .slice(
          data + bank.length * CHANNEL_T_LEN,
          data + capacity * CHANNEL_T_LEN,
        )
        .every((b) => b === 0),
      `${bank.length}: unused room zeroed`,
    )
  }
  ok(
    'withBank writes 42, 5 or 0 instruments: only the count and the room change, the rest of the room is zero',
  )
}

// the user's bank: size and overrides; shipped = the image untouched; a missing id plays the shipped one
{
  const img = image()
  assert.equal(
    withUserBank(img, user(42), ids, library, INIT_INSTRUMENT_ID),
    img,
    'shipped bank: the very same image',
  )
  const lib = {
    ...library,
    mine: {
      id: 'mine',
      name: 'Mine',
      system: false,
      instrument: shipped[5],
    },
  }
  const one = readBank(
    withUserBank(img, user(42, { 7: 'mine' }), ids, lib, INIT_INSTRUMENT_ID)
      .mem,
  )
  for (const [i, b] of one.entries())
    assert.deepEqual(b, bytesOf(i === 7 ? shipped[5] : shipped[i]), `slot ${i}`)
  assert.deepEqual(
    bankIds(user(42, { 3: 'gone' }), ids, library, INIT_INSTRUMENT_ID)[3],
    ids[3],
    'a missing id plays the shipped instrument',
  )
  const small = readBank(
    withUserBank(
      img,
      user(5, { 2: 'mine', 30: 'mine' }),
      ids,
      lib,
      INIT_INSTRUMENT_ID,
    ).mem,
  )
  assert.equal(small.length, 5)
  for (const [i, b] of small.entries())
    assert.deepEqual(b, bytesOf(i === 2 ? shipped[5] : shipped[i]), `slot ${i}`)
  assert.equal(
    readBank(withUserBank(img, user(0), ids, library, INIT_INSTRUMENT_ID).mem)
      .length,
    0,
  )
  const summaries = [
    user(42),
    user(42, { 1: 'mine' }),
    user(5),
    user(5, { 2: 'mine', 30: 'mine' }),
    user(1),
  ].map((b) => bankSummary(b, ids))
  assert.deepEqual(summaries, [
    'factory bank',
    'your bank · 42 positions · 1 changed from factory',
    'your bank · 5 positions · 0 changed from factory',
    'your bank · 5 positions · 1 changed from factory',
    'your bank · 1 position · 0 changed from factory',
  ])
  ok(
    'withUserBank: shipped sends the image as is; overrides, a smaller size and 0 positions go in; overrides past the size wait',
  )
}

// a saved bank survives a reload; overrides whose instrument is gone, or past the room, are dropped and counted
{
  const v15 = JSON.parse(read('./fixtures/state-v15.json'))
  const settings = {}
  const fresh = restoreState(v15, library, { settings })
  assert.ok(fresh.ok)
  assert.deepEqual(
    fresh.state.bank,
    user(42),
    'an old save starts with the shipped bank',
  )
  const saved = {
    ...fresh.state,
    bank: user(7, { 2: ids[9], 4: 'gone', x: ids[1], 42: ids[1], 30: ids[2] }),
  }
  const back = restoreState(JSON.parse(JSON.stringify(saved)), library, {
    settings,
  })
  assert.ok(back.ok)
  assert.deepEqual(back.state.bank, user(7, { 2: ids[9], 30: ids[2] }))
  assert.equal(
    back.dangling,
    fresh.dangling + 3,
    'the dropped overrides are counted, not hidden',
  )
  for (const bank of [
    [],
    {},
    user(43),
    user(-1),
    user(2.5),
    { size: 3, overrides: [] },
  ])
    assert.equal(
      restoreState({ ...saved, bank }, library, { settings }).ok,
      false,
      `unreadable: ${JSON.stringify(bank)}`,
    )
  ok(
    'state.bank persists size and overrides; unknown ids, non-slot keys and slots past the room are dropped and counted',
  )
}

{
  // golden from the firmware (bootloader/export_editor.py): its with_bank + fw2syx on a stale room
  const base = imageFromHex(read('./fixtures/bank-vector.hex'))
  const insts = JSON.parse(read('./fixtures/bank-vector.json'))
  const golden = readFileSync(
    new URL('./fixtures/bank-vector.syx', import.meta.url),
  )
  assert.ok(insts.length > 1 && golden.length > 0, 'bank vector is empty')
  const ours = Buffer.from(memToFrames(withBank(base, insts).mem).flat())
  assert.ok(
    ours.equals(golden),
    `the editor's bank stream differs from the firmware's (${ours.length} vs ${golden.length} B)`,
  )
  ok(
    `a user bank of ${insts.length} reaches the wire byte for byte as the firmware's with_bank + fw2syx`,
  )
}

{
  // what this browser last flashed: read back from the image, then compared with the bank being edited
  const names = ids.map((id) => library[id].name)
  const sent = withUserBank(
    image(),
    user(5, { 2: ids[9] }),
    ids,
    library,
    INIT_INSTRUMENT_ID,
  )
  const rec = recordFlash(
    sent.mem,
    names,
    'v2.2-dev (test)',
    'midi',
    new Date(0),
  )
  const nowBytes = (size, overrides) =>
    bankBytes(
      userBankInstruments(
        user(size, overrides),
        ids,
        library,
        INIT_INSTRUMENT_ID,
      ),
    ).map(toHex)
  assert.deepEqual(
    rec.bank.map((e) => e.bytes),
    nowBytes(5, { 2: ids[9] }),
    'record bytes = the bank the image carries',
  )
  assert.deepEqual(
    pendingSlots(nowBytes(5, { 2: ids[9] }), rec),
    [],
    'nothing pending right after',
  )
  assert.deepEqual(
    pendingSlots(nowBytes(5, { 2: ids[9], 4: ids[0] }), rec),
    [4],
    'one slot changed',
  )
  assert.deepEqual(
    pendingSlots(nowBytes(7, { 2: ids[9] }), rec),
    [5, 6],
    'grown: the new positions',
  )
  assert.deepEqual(
    pendingSlots(nowBytes(3, { 2: ids[9] }), rec),
    [3, 4],
    'shrunk: the dropped ones',
  )
  const noHeader = {
    mem: new Uint8Array(1024).fill(0xff),
    appBytes: 0,
    hasBootloader: false,
  }
  assert.equal(
    recordFlash(noHeader.mem, names, 'old', 'icsp', new Date(0)).bank,
    null,
  )
  assert.deepEqual(
    parseOnModule(null),
    { record: null, problem: null },
    'never flashed is not a problem',
  )
  assert.deepEqual(parseOnModule(JSON.stringify(rec)), {
    record: rec,
    problem: null,
  })
  for (const bad of [
    '{',
    '{}',
    JSON.stringify({ ...rec, route: 'usb' }),
    JSON.stringify({ ...rec, bank: [{ name: 1 }] }),
  ])
    assert.ok(
      parseOnModule(bad).problem,
      `accepted a broken record: ${bad.slice(0, 40)}`,
    )
  ok(
    'on-module record: read back from the image, pending slots on change/grow/shrink, broken records reported',
  )
}

console.log(`bank: ${groups} groups passed`)
