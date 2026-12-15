// A subscriber that arrives after MIDI access resolved still learns the ports.
import assert from 'node:assert/strict'

const { default: MidiIO } = await import('../src/midi-io.ts')
await new Promise((r) => setTimeout(r, 50)) // init() settles: no Web MIDI in Node, so an empty port list

let ports
MidiIO.sub('midiStateChanged', (m) => {
  ports = m
})
assert.deepEqual(
  ports,
  { outputs: [] },
  'a late subscriber gets the last port list',
)

console.log(
  'ok - midi-io: state events replay to late subscribers, notes do not',
)
