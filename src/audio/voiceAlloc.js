// POLY voice allocation of the module (find_voice_to_steal, handle_note); the MIDI In preview and the
// manual's voice lab both play it, held to scripts/fixtures/voice-alloc-traces.json from the firmware.
const OFF = 0
const HELD = 1
const SUSTAINED = 2

/** @param {number} n */
export function makePolyVoices(n) {
  const v = Array.from({ length: n }, () => ({ note: -1, state: OFF, age: 0 }))
  let age = 0
  let last = n - 1
  let pedalDown = false

  // free voices rotate from the last one used, so a released voice keeps its tail
  const pick = () => {
    for (let k = 0; k < n; k++) {
      last = (last + 1) % n
      if (v[last].state === OFF) return last
    }
    let victim = 0
    for (let i = 1; i < n; i++) {
      const s = v[i].state
      const w = v[victim].state
      if (
        (s === SUSTAINED && w === HELD) ||
        (s === w && v[i].age < v[victim].age)
      )
        victim = i
    }
    last = victim
    return victim
  }
  const strike = (/** @type {number} */ i, /** @type {number} */ note) => {
    v[i] = { note, state: HELD, age }
    return i
  }

  return {
    /** The voice to strike, or -1: a key already down is not struck again. @param {number} note */
    noteOn(note) {
      age++
      const i = v.findIndex((x) => x.note === note && x.state !== OFF)
      if (i >= 0) return v[i].state === SUSTAINED ? strike(i, note) : -1
      return strike(pick(), note)
    },
    /** The voice to key off, or -1 (none holds the note, or the pedal keeps it). @param {number} note */
    noteOff(note) {
      age++
      const i = v.findIndex((x) => x.note === note && x.state === HELD)
      if (i < 0) return -1
      if (pedalDown) {
        v[i].state = SUSTAINED
        return -1
      }
      v[i].state = OFF
      return i
    },
    /** The voices to key off. @param {boolean} down */
    pedal(down) {
      pedalDown = down
      if (down) return []
      const out = v.flatMap((x, i) => (x.state === SUSTAINED ? [i] : []))
      for (const i of out) v[i].state = OFF
      return out
    },
    /** The note voice i sounds, or -1. @param {number} i */
    sounding: (i) => (v[i].state === OFF ? -1 : v[i].note),
  }
}
