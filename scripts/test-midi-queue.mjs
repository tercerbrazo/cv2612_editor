// src/midi-io.ts queue: paced at the speed preset whatever is queued again, and every CC to the device
// it was queued for, even after the MIDI Out changes.
import assert from 'node:assert/strict'

const saved = new Map()
globalThis.localStorage = {
  getItem: (k) => (saved.has(k) ? saved.get(k) : null),
  setItem: (k, v) => saved.set(k, String(v)),
  removeItem: (k) => saved.delete(k),
}
const sent = { a: [], b: [] }
const port = (id) => ({
  id,
  name: id,
  state: 'connected',
  send: (m) => sent[id].push({ at: performance.now(), m: [...m] }),
})
const outputs = new Map([
  ['a', port('a')],
  ['b', port('b')],
])
Object.defineProperty(globalThis, 'navigator', {
  configurable: true,
  value: {
    requestMIDIAccess: async () => ({ outputs, inputs: new Map() }),
  },
})
// the storage events another tab's writes raise
globalThis.window = new EventTarget()
const { STORAGE_KEY } = await import('../src/utils/storage.ts')
// a module on firmware main: every CC known, the queue alone under test (test-fw-gate holds the gate)
saved.set(
  STORAGE_KEY.fwTarget,
  JSON.stringify({
    v: 1,
    version: 'main',
    from: 'pick',
  }),
)
const { default: MidiIO, sendCut } = await import('../src/midi-io.ts')
const { tabOwner } = await import('../src/tab-owner.ts')
await new Promise((r) => setTimeout(r, 20))

// a tab that does not own the editor queues and sends nothing: CC, CC to a named device, raw
for (const owns of [null, false]) {
  tabOwner.owns = owns
  MidiIO.chooseMidiOut('a')
  assert.equal(
    MidiIO.sendCCTo('b', 0, 1, 2),
    false,
    `owns=${owns}: nothing queued`,
  )
  MidiIO.sendCC(0, 1, 2)
  MidiIO.sendRaw([0x90, 60, 100])
  await new Promise((r) => setTimeout(r, 100))
  assert.deepEqual([sent.a, sent.b], [[], []], `owns=${owns}: nothing sent`)
}
tabOwner.owns = true

const NORMAL_MS = 8
MidiIO.setSpeedPreset('normal')
MidiIO.chooseMidiOut('a')

// a CC that is not three bytes refuses: masked, undefined or 128 would go out as a valid 0
// (CC1 is in the firmware's tables, so only the byte check can refuse it)
for (const cc of [
  [0, 1, undefined],
  [0, undefined, 0],
  [undefined, 1, 0],
  [0, 1, 128],
  [0, 128, 1],
  [16, 1, 0],
  [0, 1, 1.5],
  [0, 1, -1],
])
  assert.throws(
    () => MidiIO.sendCC(...cc),
    /not a CC/,
    `sendCC(${cc.join(', ')}) must refuse, not send`,
  )
await new Promise((r) => setTimeout(r, 50))
assert.deepEqual([sent.a, sent.b], [[], []], 'the refused CCs sent nothing')
console.log('ok - a CC with a byte out of range or missing refuses: 8 cases')

const gaps = (list) => list.slice(1).map((s, i) => s.at - list[i].at)
const reset = () => {
  sent.a = []
  sent.b = []
}

// a SYNC sent twice: the second copy replaces every queued CC
reset()
const N = 40
assert.equal(MidiIO.outBusy(), false, 'an empty queue is not busy')
for (let i = 0; i < N; i++) MidiIO.sendCC(0, 10 + i, 1)
assert.equal(MidiIO.outBusy(), true, 'a queued CC makes it busy')
await new Promise((r) => setTimeout(r, 30))
for (let i = 0; i < N; i++) MidiIO.sendCC(0, 10 + i, 2)
await MidiIO.whenIdle()
assert.equal(MidiIO.outBusy(), false, 'busy no more once the last CC is out')
const g = gaps(sent.a)
const values = sent.a.filter((s) => s.m[2] === 2).map((s) => s.m[1])
assert.deepEqual(
  values,
  Array.from({ length: N }, (_, i) => 10 + i),
  'every CC queued again goes out with its newest value, in the order queued',
)
assert.ok(
  Math.max(...g) < NORMAL_MS * 4,
  `a CC queued again waits behind the whole queue: a ${Math.round(Math.max(...g))} ms silence at ${NORMAL_MS} ms per CC`,
)
assert.ok(
  Math.min(...g) > NORMAL_MS / 2,
  `CCs queued again go out together: ${sent.a.length} CCs, the closest ${Math.min(...g).toFixed(1)} ms apart at ${NORMAL_MS} ms per CC`,
)
console.log(
  `ok - a SYNC sent twice keeps its pace: ${sent.a.length} CCs, ${Math.min(...g).toFixed(1)}..${Math.max(...g).toFixed(1)} ms apart`,
)

// the MIDI Out changes while CCs wait: they still go to the device they were queued for
reset()
for (let i = 0; i < 20; i++) MidiIO.sendCC(0, 10 + i, 3)
MidiIO.chooseMidiOut('b')
for (let i = 0; i < 5; i++) MidiIO.sendCC(0, 10 + i, 4)
await MidiIO.whenIdle()
assert.equal(
  sent.a.length,
  20,
  `the device the CCs were queued for got ${sent.a.length} of 20`,
)
assert.ok(
  sent.a.every((s) => s.m[2] === 3),
  'a CC queued for the other device reached this one',
)
assert.equal(
  sent.b.length,
  5,
  `the newly picked device got ${sent.b.length} CCs, not its 5`,
)
console.log(
  'ok - CCs queued before a MIDI Out change reach the device they were queued for',
)

// a command queued again moves behind what was queued since: a clear then a step stays in order
reset()
MidiIO.chooseMidiOut('a')
const CLEAR = [15, 111, 127]
const STEP = [15, 108, 5]
MidiIO.sendCC(...CLEAR)
MidiIO.sendCC(...STEP)
MidiIO.sendCC(...CLEAR)
await MidiIO.whenIdle()
assert.deepEqual(
  sent.a.map((s) => s.m.slice(1)),
  [STEP.slice(1), CLEAR.slice(1)],
  'a command queued again keeps its place instead of moving behind the step queued after it',
)
console.log('ok - a command queued again goes behind what was queued since')

// a device queued for, with its own CC1, then released: the release goes behind it
reset()
MidiIO.sendCCTo('a', 0, 1, 64)
MidiIO.chooseMidiOut('b')
MidiIO.sendCCTo('a', 15, 116, 0)
await MidiIO.whenIdle()
assert.deepEqual(
  sent.a.map((s) => s.m.slice(1)),
  [
    [1, 64],
    [116, 0],
  ],
  'a release overtook the CC1 queued before it',
)
assert.equal(sent.b.length, 0, 'the release went to the newly picked device')
console.log('ok - a release to the previous device goes behind its queued CC1')
// a VERIFY waits for the queue, then its CRC goes where the state went, not to a device picked meanwhile
reset()
MidiIO.chooseMidiOut('a')
for (let i = 0; i < 10; i++) MidiIO.sendCC(0, 10 + i, 5)
const verify = MidiIO.sendWhenIdle(() => [[15, 115, 0x70]])
MidiIO.chooseMidiOut('b')
await verify
await MidiIO.whenIdle()
assert.deepEqual(
  sent.a.at(-1)?.m,
  [0xbf, 115, 0x70],
  'the CRC did not follow the state it checks to its device',
)
assert.equal(
  sent.b.length,
  0,
  'the CRC went to the device picked while it waited',
)
console.log(
  'ok - a CRC sent once the queue drains goes to the device the state went to',
)
// taken over mid-SYNC: the queue stops here, this tab says so and hands what it lost to the new owner
reset()
sendCut.here = null
MidiIO.chooseMidiOut('a')
MidiIO.sendSync(Array.from({ length: 30 }, (_, i) => [0, 20 + i, 3]))
await new Promise((r) => setTimeout(r, 40))
const before = sent.a.length
assert.ok(
  before > 0 && before < 30,
  `fixture: the SYNC under way (${before} out)`,
)
tabOwner.owns = false
await new Promise((r) => setTimeout(r, 0))
assert.equal(
  MidiIO.outBusy(),
  false,
  'the queue of a tab taken over is dropped',
)
assert.deepEqual(
  sendCut.here,
  { messages: 30 - before, sync: true },
  'a SYNC cut short by a take-over said nothing in the tab that sent it',
)
assert.deepEqual(
  JSON.parse(saved.get(STORAGE_KEY.sendCut) ?? 'null'),
  { messages: 30 - before, sync: true },
  'and the tab taking over is not told',
)
await new Promise((r) => setTimeout(r, 100))
assert.equal(sent.a.length, before, 'nothing more goes out')
MidiIO.sendRaw([0x90, 60, 100])
assert.equal(
  sendCut.here.messages,
  31 - before,
  'a raw message refused after the take-over is counted too',
)
console.log(
  'ok - a take-over mid-SYNC: the queue is dropped, counted, said and handed on',
)

// the new owner hears it from the storage event, and only an owner does
sendCut.there = null
const land = () => {
  const e = new Event('storage')
  e.key = STORAGE_KEY.sendCut
  e.newValue = JSON.stringify({ messages: 7, sync: true })
  window.dispatchEvent(e)
}
land()
assert.equal(sendCut.there, null, 'a read-only tab offers nothing')
tabOwner.owns = true
land()
assert.deepEqual(
  sendCut.there,
  { messages: 7, sync: true },
  'the tab that took over is not told a SYNC was cut short',
)
console.log('ok - the tab that took over learns the SYNC was cut short')

const garbled = new Event('storage')
garbled.key = STORAGE_KEY.sendCut
garbled.newValue = '{not json'
window.dispatchEvent(garbled)
assert.deepEqual(
  sendCut.there,
  { messages: 7, sync: true },
  "another build's unreadable cut replaced or broke what the owner offers",
)
console.log('ok - a cut it cannot read changes nothing the owner offers')
process.exit(0)
