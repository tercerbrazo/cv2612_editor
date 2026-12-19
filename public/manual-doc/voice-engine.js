// Voice allocation of the module (handle_note in module.cpp), per play mode. The knob tables come
// from the firmware; gen_manual_data.py --check replays scripted plays here and on the firmware.
import { makePolyVoices } from './voice-alloc.js'

function makeVoiceEngine(T) {
  const N = 6, HELD = 1, OFF = 0, SUSTAINED = 2
  let poly = makePolyVoices(N), pedalDown = false
  const v = Array.from({ length: N }, () => ({ note: 0, state: OFF, age: 0, keyed: false }))
  let mode = 'MONO', y = 0, z = 0, stack = [], step = 255, vi = 0, age = 0, prevRand = -1
  const k = (x) => Math.max(-128, Math.min(127, Math.round(x))) + 128
  const trigger = (i, n) => { v[i].note = n; v[i].age = age; v[i].state = HELD; v[i].keyed = true }
  const release = (i) => { v[i].state = OFF; v[i].keyed = false }
  const interval = (i) => {
    if (mode === 'DUO') return i >= 3 ? T.interval_y[k(y)] : 0
    if (mode === 'TRIO') return i >= 4 ? T.interval_z[k(z)] : i >= 2 ? T.interval_y[k(y)] : 0
    if (mode === 'CHORD') { const c = T.chords[T.chord[k(y)]].semitones; return (i >= 4 ? c[2] : i >= 2 ? c[1] : 0) * T.counts_per_semi }
    return 0
  }
  const pickRandom = (prev) => { let r; do r = Math.floor(Math.random() * N); while (r === prev); return r }
  // ch: MIDI channel, 0-based; only MULTI reads it
  function noteOn(n, ch = 0) {
    age++
    switch (mode) {
      case 'MONO': case 'DUO': case 'TRIO': case 'CHORD':
        for (let i = 0; i < N; i++) {
          if (stack.length === 0) trigger(i, n)
          else { v[i].note = n; v[i].age = age; v[i].state = HELD }
        }
        if (!stack.includes(n) && stack.length < 16) stack.push(n)
        break
      case 'SEQ':
        step = step >= T.sequence_steps ? 0 : step + 1
        for (let i = 0; i < N; i++) {
          if ((1 << step) & T.sequence[i]) trigger(i, n)
          else v[i].keyed = false
        }
        break
      case 'RAND':
        if (v[vi].state === HELD) release(vi)
        vi = pickRandom(vi)
        trigger(vi, n)
        break
      case 'POLY': {
        const i = poly.noteOn(n)
        if (i >= 0) trigger(i, n)
        break
      }
      case 'MULTI':
        if (ch < N) trigger(ch, n)
    }
  }
  function noteOff(n, ch = 0) {
    age++
    switch (mode) {
      case 'MONO': case 'DUO': case 'TRIO': case 'CHORD':
        stack = stack.filter((x) => x !== n)
        if (stack.length === 0) v.forEach((_, i) => release(i))
        else v.forEach((x) => { x.note = stack[stack.length - 1]; x.age = age; x.state = HELD })
        break
      case 'SEQ':
        v.forEach((x, i) => { if (x.note === n && x.state === HELD) release(i) })
        break
      case 'RAND':
        if (v[vi].note === n && v[vi].state === HELD) release(vi)
        break
      case 'POLY': {
        const i = poly.noteOff(n)
        if (i >= 0) release(i)
        break
      }
      case 'MULTI':
        if (ch < N && v[ch].state === HELD && v[ch].note === n) {
          if (pedalDown) v[ch].state = SUSTAINED
          else release(ch)
        }
    }
  }
  // the sustain pedal (CC64); the lab models it in POLY and MULTI only
  function pedal(down) {
    if (mode === 'POLY') { for (const i of poly.pedal(down)) release(i); return }
    if (mode !== 'MULTI') throw new Error(`the voice lab has no sustain pedal in ${mode}`)
    pedalDown = down
    if (!down) v.forEach((x, i) => { if (x.state === SUSTAINED) release(i) })
  }
  function setMode(m) {
    mode = m; stack = []; step = 255; vi = 0; age = 0; poly = makePolyVoices(N); pedalDown = false
    v.forEach((x) => { x.note = 0; x.state = OFF; x.age = 0; x.keyed = false })
  }
  // the voices as they sound now: semitones from MIDI note 0, and whether each is keyed
  const voices = () => v.map((x, i) => ({ on: x.keyed, semi: x.note + interval(i) / T.counts_per_semi, note: x.note }))
  return {
    setMode, noteOn, noteOff, pedal, voices,
    setY: (x) => { y = x }, setZ: (x) => { z = x },
    get mode() { return mode }, get y() { return y }, get z() { return z }, held: () => stack.slice(),
    chordName: () => T.chords[T.chord[k(y)]].name, intervalY: () => T.interval_y[k(y)] / T.counts_per_semi, intervalZ: () => T.interval_z[k(z)] / T.counts_per_semi,
  }
}

export { makeVoiceEngine }
