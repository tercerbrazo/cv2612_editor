// Editable instrument bank (DR-55): the editor writes a user's bank into a firmware image behind
// the firmware's bank header. Run: node --experimental-transform-types scripts/test-bank.mjs
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { bankInstruments, BANK_LR, findBank, readBank, withBank, withUserBank } from '../src/flasher/bank.ts'
import { decodePatchChannel } from '../src/monitor-frames.ts'
import { BANK_HEADER_LEN, BANK_MAGIC, BOOT_START } from '../src/utils/bootProtocol.gen.ts'
import { CHANNEL_T_LEN, encodeChannel } from '../src/utils/channelBytes.ts'
import { parseIntelHex } from '../src/utils/ispFlasher.ts'
import { factoryBankIds, factoryLibrary, restoreState } from '../src/utils/persist.ts'

const read = (p) => readFileSync(new URL(p, import.meta.url), 'utf8')
let groups = 0
const ok = (what) => (groups++, console.log(`ok - ${what}`))

const factory = JSON.parse(read('../src/instruments.json'))
const library = factoryLibrary(factory)
const ids = factoryBankIds(factory)
const manifest = JSON.parse(read('../public/firmware/manifest.json'))
const withHeader = manifest.firmwares.filter((f) => {
  try {
    findBank(parseIntelHex(read(`../public/firmware/${f.file}`)).mem)
    return true
  } catch {
    return false
  }
})
assert.ok(withHeader.length >= 1, `no shipped firmware carries the bank header (${manifest.firmwares.map((f) => f.id)})`)
const image = () => {
  const { mem } = parseIntelHex(read(`../public/firmware/${withHeader[0].file}`))
  return { mem, appBytes: 0, hasBootloader: false }
}
const bytesOf = (inst) => Uint8Array.from(encodeChannel(inst, BANK_LR))

// the editor's factory bank, encoded, is byte for byte what the firmware build put behind the header
{
  const bank = readBank(image().mem)
  assert.equal(bank.length, factory.length, `firmware bank has ${bank.length} slots, editor factory bank ${factory.length}`)
  factory.forEach((inst, i) => assert.deepEqual(bank[i], bytesOf(inst), `slot ${i} (${inst.name})`))
  ok(`${withHeader[0].id}: the ${bank.length} factory instruments match the editor's encoding byte for byte`)
}

// encodeChannel is the exact inverse of the monitor's decoder
{
  for (const inst of factory) {
    const d = decodePatchChannel(bytesOf(inst))
    for (const k of ['al', 'fb', 'fms', 'ams']) assert.equal(d[k], inst[k], `${inst.name}.${k}`)
    assert.equal(d.lr, BANK_LR)
    d.ops.forEach((op, o) => Object.entries(op).forEach(([k, v]) => assert.equal(v, inst.operators[o][k], `${inst.name} op${o}.${k}`)))
  }
  assert.throws(() => encodeChannel({ ...factory[0], operators: factory[0].operators.slice(0, 3) }, 3), /channel_t is 26/)
  ok(`encodeChannel round-trips through decodePatchChannel for all ${factory.length} factory instruments`)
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
    'no header (older firmware)': [variant((m) => m.fill(0, head, head + 4)), /no editable bank/],
    'header twice': [variant((m) => m.set([...magic, m[head + 4], m[head + 5]], 0x100)), /appears 2 times/],
    'another instrument size': [variant((m) => (m[head + 5] = 27)), /27-byte instruments/],
    'bank running past the app area': [variant((m) => (m.fill(0, head, head + 4), m.set([...magic, 43, CHANNEL_T_LEN], BOOT_START - 200))), /past the app area/],
  }
  for (const [what, [mem, why]] of Object.entries(cases)) assert.throws(() => findBank(mem), why, what)
  assert.throws(() => withBank(img, factory.slice(1)), /has 43 bank slots, the editor's bank has 42/)
  ok(`findBank refuses ${Object.keys(cases).length} malformed images; withBank refuses a bank of another size`)
}

// writing a bank touches only the bank's bytes
{
  const img = image()
  const { data, count } = findBank(img.mem)
  const reversed = [...factory].reverse()
  const out = withBank(img, reversed)
  assert.notEqual(out.mem, img.mem, 'the source image is not modified')
  for (let a = 0; a < img.mem.length; a++)
    if (a < data || a >= data + count * CHANNEL_T_LEN) assert.equal(out.mem[a], img.mem[a], `byte 0x${a.toString(16)} outside the bank changed`)
  readBank(out.mem).forEach((b, i) => assert.deepEqual(b, bytesOf(reversed[i]), `slot ${i}`))
  ok('withBank rewrites only the bank region, and reads back what it wrote')
}

// overrides: none = the image untouched; one = only that slot; a missing id = the factory instrument
{
  const img = image()
  assert.equal(withUserBank(img, {}, ids, library), img, 'factory bank: the very same image')
  const lib = { ...library, mine: { id: 'mine', name: 'Mine', system: false, hash: 0, instrument: factory[5] } }
  const out = readBank(withUserBank(img, { 7: 'mine' }, ids, lib).mem)
  out.forEach((b, i) => assert.deepEqual(b, bytesOf(i === 7 ? factory[5] : factory[i]), `slot ${i}`))
  assert.deepEqual(bytesOf(bankInstruments({ 3: 'gone' }, ids, library)[3]), bytesOf(factory[3]), 'a missing id plays the factory instrument')
  ok('withUserBank: no overrides sends the image as is, one override changes one slot, a missing id falls back')
}

// a saved bank survives a reload; slots whose instrument is gone are dropped and counted
{
  const v15 = JSON.parse(read('./fixtures/state-v15.json'))
  const settings = {}
  const fresh = restoreState(v15, library, { settings })
  assert.ok(fresh.ok)
  assert.deepEqual(fresh.state.bank, {}, 'an old save starts with the factory bank')
  const saved = { ...fresh.state, bank: { 2: ids[9], 4: 'gone', x: ids[1] } }
  const back = restoreState(JSON.parse(JSON.stringify(saved)), library, { settings })
  assert.ok(back.ok)
  assert.deepEqual(back.state.bank, { 2: ids[9] })
  assert.equal(back.dangling, fresh.dangling + 2, 'the dropped slots are counted, not hidden')
  const broken = restoreState({ ...saved, bank: [] }, library, { settings })
  assert.equal(broken.ok, false, 'a bank that is not a slot map makes the save unreadable')
  ok('state.bank persists; unknown ids and non-slot keys are dropped and counted')
}

console.log(`bank: ${groups} groups passed`)
