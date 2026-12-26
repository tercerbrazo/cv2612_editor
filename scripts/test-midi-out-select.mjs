// MidiIO's output selection: every view of it follows one announcement (src/midi-io.ts).
import assert from 'node:assert/strict'

const port = (id) => ({ id, name: id, state: 'connected', send() {} })
const outputs = new Map(
  ['port-a', 'port-b', 'port-c'].map((id) => [id, port(id)]),
)
Object.defineProperty(globalThis, 'navigator', {
  configurable: true,
  value: { requestMIDIAccess: async () => ({ outputs, inputs: new Map() }) },
})
globalThis.localStorage = {
  getItem: () => null,
  setItem() {},
  removeItem() {},
}
const { default: MidiIO } = await import('../src/midi-io.ts')
await new Promise((r) => setTimeout(r, 20))

{
  const seen = []
  const unsub = MidiIO.sub('midiOutSelected', ({ id }) => seen.push(id))
  MidiIO.chooseMidiOut('port-a')
  MidiIO.chooseMidiOut('port-a') // same: no event
  MidiIO.chooseMidiOut('port-b')
  unsub()
  MidiIO.chooseMidiOut('port-c') // unsubscribed: not seen
  assert.deepEqual(
    seen,
    ['port-a', 'port-b'],
    'every real change, and only those, is announced',
  )
  assert.equal(MidiIO.getMidiOutId(), 'port-c')
  console.log(
    'ok - chooseMidiOut announces each change to every view (midiOutSelected)',
  )
}
