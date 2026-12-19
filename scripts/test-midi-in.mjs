// The MIDI In input as the preview hears it: notes (velocity 0 is a note off) and the sustain pedal.
import assert from 'node:assert/strict'
import { PEDAL_CC, PEDAL_DOWN_MIN } from '../src/utils/playModes.gen.ts'

const input = { id: 'kbd', name: 'Keys', onmidimessage: null }
Object.defineProperty(globalThis, 'navigator', {
  value: {
    requestMIDIAccess: async () => ({
      inputs: new Map([['kbd', input]]),
      outputs: new Map(),
      onstatechange: null,
    }),
  },
})
const { default: MidiIO } = await import('../src/midi-io.ts')
await new Promise((r) => setTimeout(r, 50))
MidiIO.setMidiInId('kbd')
assert.ok(input.onmidimessage, 'choosing the input listens to it')

const heard = []
MidiIO.sub('midiNote', (n) => heard.push(['note', n.note, n.on]))
MidiIO.sub('midiPedal', (p) => heard.push(['pedal', p.down]))
const send = (...bytes) => input.onmidimessage({ data: new Uint8Array(bytes) })
send(0x90, 60, 100)
send(0x93, 62, 0)
send(0x80, 60, 0)
send(0xb0, PEDAL_CC, PEDAL_DOWN_MIN)
send(0xb5, PEDAL_CC, PEDAL_DOWN_MIN - 1)
send(0xb0, PEDAL_CC + 1, 127)
send(0xe0, 0, 64)
assert.deepEqual(heard, [
  ['note', 60, true],
  ['note', 62, false],
  ['note', 60, false],
  ['pedal', true],
  ['pedal', false],
])
console.log(
  `ok - midi-in: notes on any channel, velocity 0 releases, CC${PEDAL_CC} from ${PEDAL_DOWN_MIN} holds the pedal, other messages ignored`,
)
