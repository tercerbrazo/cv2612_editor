// The MIDI In preview hands out its six voices the way the module does.
import assert from 'node:assert/strict'
import { allocateVoice } from '../src/audio/voiceAlloc.ts'

const held = new Map()
const on = (note) => {
  const ch = allocateVoice(held, note, 6)
  held.set(note, ch)
  return ch
}
const off = (note) => held.delete(note)

assert.deepEqual(
  [60, 62, 64, 65, 67, 69].map(on),
  [0, 1, 2, 3, 4, 5],
  'free channels in order',
)
off(64)
assert.equal(on(71), 2, 'a released channel is free again')
assert.equal(on(72), 0, 'all six held: the oldest note (60) is stolen')
assert.ok(!held.has(60), 'the stolen note is no longer held')
assert.equal(on(62), 1, 'a held note pressed again keeps its channel')
assert.equal(
  on(74),
  3,
  'the next steal skips 62, now the newest: 65 is the oldest',
)
assert.equal(on(76), 4, 'then 67')
assert.equal(on(77), 5, 'then 69')
assert.equal(
  on(79),
  2,
  'then 71, the one that took the freed channel: never the note just played',
)
assert.equal(held.size, 6)
console.log(
  'voice-alloc: free first, then the oldest held note, as the module steals',
)
