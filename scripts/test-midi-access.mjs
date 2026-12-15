/*
 * MidiIO must say why the output list is empty (src/midi-io.ts).
 */
import assert from 'node:assert/strict'

let grant = false
Object.defineProperty(globalThis, 'navigator', {
  configurable: true,
  value: {
    requestMIDIAccess: async () => {
      if (!grant)
        throw Object.assign(new Error('Permission denied'), {
          name: 'SecurityError',
        })
      const outputs = new Map([['o1', { id: 'o1', name: 'USB MIDI' }]])
      return { outputs, inputs: new Map(), onstatechange: null }
    },
  },
})
globalThis.localStorage = { getItem: () => null, setItem: () => {} }

const { default: MidiIO } = await import('../src/midi-io.ts')
await new Promise((r) => setTimeout(r, 0)) // module-load init settles

let n = 0
const ok = (name, fn) => {
  fn()
  n++
  console.log(`ok - ${name}`)
}

ok('denied access is reported, not an empty list with no reason', () => {
  assert.equal(MidiIO.getOutputs().length, 0)
  assert.match(MidiIO.getAccessError() ?? '', /SecurityError/)
})

let events = 0
MidiIO.sub('midiStateChanged', () => events++)
grant = true
await MidiIO.init()
ok('a retry after allowing clears the error and lists the outputs', () => {
  assert.equal(MidiIO.getAccessError(), null)
  assert.deepEqual(
    MidiIO.getOutputs().map((o) => o.name),
    ['USB MIDI'],
  )
  assert.ok(events > 0, 'the selector was not told to re-render')
})

console.log(`\n${n} midi-access checks passed`)
