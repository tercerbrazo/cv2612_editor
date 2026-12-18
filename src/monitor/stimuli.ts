/*
 * MIDI test stimuli for the Monitor tab: canned CC setups, test notes,
 * a note sweep and a pitch-bend ramp, meant to be fired while watching the
 * telemetry charts. Everything goes through the shared MidiIO singleton, so
 * the stimuli use the SAME MIDI output the Editor tab has selected.
 * Only timing/sequencing here — the buttons live in Monitor.tsx.
 */
import { COMMANDS_CHANNEL, MidiCommands } from '../enums'
import MidiIO from '../midi-io'
import { GLOBAL_LFO_CC } from '../utils/fwProtocol.gen'
import { MOD_W_CC, SCENE_W_CC } from '../utils/morphScenes.gen'
import { paceEvery } from '../utils/pace'
import { CONCERT_MUL } from '../utils/pitchModel'
import { cleanStateCCs } from '../utils/settingsCC'
import { paramMessage } from '../utils/syncMessages'
import { CAPTURE_RESTS_VALUE } from './calibration'

// notes/bend go out on channel 0: the module filters by midi_recv_channel,
// which defaults to OMNI, so any channel works
const NOTE_CH = 0
const NOTE_VELOCITY = 100
export const TEST_NOTE_DEFAULT = 57 // A3

export const sendCleanState = () => {
  for (const [ch, cc, v] of cleanStateCCs()) MidiIO.sendCC(ch, cc, v)
}

// "Sine patch": a single sine carrier on patch A, channel 1 (MIDI ch0)
// A single pure sine: AL=7 (4 parallel carriers) with only op0 audible, FB=0,
// MUL=CONCERT_MUL, constant-amplitude envelope, and every LFO path (AMS/FMS/op AM + the
// global LFO in sendSinePatch) forced off so a stale patch can't add vibrato.
const SINE_PATCH: [Param, OperatorId, number][] = [
  ['al', 0, 7],
  ['fb', 0, 0],
  ['ams', 0, 0], // no LFO amplitude-mod depth
  ['fms', 0, 0], // no LFO freq-mod depth (kills the vibrato path)
  ['lr', 0, 3],
  ['ar', 0, 31],
  ['d1', 0, 0],
  ['sl', 0, 0],
  ['d2', 0, 0],
  ['rr', 0, 15],
  ['tl', 0, 0],
  ['mul', 0, CONCERT_MUL],
  ['det', 0, 0],
  ['rs', 0, 0],
  ['am', 0, 0],
  ['tl', 1, 127],
  ['tl', 2, 127],
  ['tl', 3, 127],
]

export const sendSinePatch = () => {
  for (const [id, op, val] of SINE_PATCH)
    MidiIO.sendCC(...paramMessage(id, 0, 0, op, val))
  MidiIO.sendCC(NOTE_CH, MOD_W_CC, SCENE_W_CC[0]) // W on scene A: the morph does not bite
  MidiIO.sendCC(NOTE_CH, GLOBAL_LFO_CC, 0) // global LFO off (live YM_LFO write): no vibrato/tremolo
}

// "Capture rests": the commands channel, as the editor's bind/save commands in context.tsx.
// The module block-averages all inputs (~60ms) and stores pitch/X/Y/Z rests and trimmer centers.
export const sendCaptureRests = () =>
  MidiIO.sendCC(
    COMMANDS_CHANNEL,
    MidiCommands.SET_CALIBRATION_STEP,
    CAPTURE_RESTS_VALUE,
  )

// telemetry ON/OFF via TOGGLE_DEBUG (val 1/0); the stream returns over Web Serial
export const sendToggleDebug = (on: boolean) =>
  MidiIO.sendCC(COMMANDS_CHANNEL, MidiCommands.TOGGLE_DEBUG, on ? 1 : 0)

export const noteOn = (note: number) =>
  MidiIO.sendRaw([0x90 | NOTE_CH, note & 0x7f, NOTE_VELOCITY])

export const noteOff = (note: number) =>
  MidiIO.sendRaw([0x80 | NOTE_CH, note & 0x7f, 0])

const sendBend = (v14: number) =>
  MidiIO.sendRaw([0xe0 | NOTE_CH, v14 & 0x7f, (v14 >> 7) & 0x7f])

export type Runner = { cancel: () => void }

// "Note sweep": 21..117 in steps of 6, 400ms each
const NOTE_SWEEP_FROM = 21
const NOTE_SWEEP_TO = 117
const NOTE_SWEEP_STEP = 6
const NOTE_SWEEP_MS = 400

// onNote reports the sounding note, null when the sweep ends
export const runNoteSweep = (onNote: (n: number | null) => void): Runner => {
  let current: number | null = NOTE_SWEEP_FROM
  noteOn(current)
  onNote(current)
  const stop = paceEvery(NOTE_SWEEP_MS, () => {
    if (current === null) return
    noteOff(current)
    const next = current + NOTE_SWEEP_STEP
    if (next > NOTE_SWEEP_TO) {
      stop()
      current = null
      onNote(null)
      return
    }
    current = next
    noteOn(current)
    onNote(current)
  })
  return {
    cancel: () => {
      stop()
      if (current !== null) noteOff(current)
      current = null
      onNote(null)
    },
  }
}

// "Bend ramp": center to max over BEND_MS, then snap back to center
const BEND_CENTER = 8192
const BEND_MAX = 16383
const BEND_MS = 2000
const BEND_TICK_MS = 40

export const runBendRamp = (onDone: () => void): Runner => {
  const t0 = performance.now()
  sendBend(BEND_CENTER)
  const stop = paceEvery(BEND_TICK_MS, () => {
    const k = Math.min(1, (performance.now() - t0) / BEND_MS)
    sendBend(BEND_CENTER + Math.round(k * (BEND_MAX - BEND_CENTER)))
    if (k >= 1) {
      stop()
      sendBend(BEND_CENTER)
      onDone()
    }
  })
  return {
    cancel: () => {
      stop()
      sendBend(BEND_CENTER)
      onDone()
    },
  }
}
