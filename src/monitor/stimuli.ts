/*
 * MIDI test stimuli for the Monitor tab: canned CC setups, test notes,
 * a note sweep and a pitch-bend ramp, meant to be fired while watching the
 * telemetry charts. Everything goes through the shared MidiIO singleton, so
 * the stimuli use the SAME MIDI output the Editor tab has selected.
 * Only timing/sequencing here — the buttons live in Monitor.tsx.
 */
import { sendCrc32, state } from '../context'
import { noteChannel } from '../diagnostics/tuning'
import { COMMANDS_CHANNEL, MidiCommands } from '../enums'
import MidiIO from '../midi-io'
import { followMessage, releaseMessage } from '../utils/follow'
import { followUi, lastSelected } from '../utils/lastCell'
import { paceEvery } from '../utils/pace'
import { cleanStateCCs } from '../utils/settingsCC'
import type { CcMessage } from '../utils/syncMessages'
import { CAPTURE_RESTS_VALUE } from './calibration'
import {
  cleanStateRestoreMessages,
  sineMessages,
  sineRestoreMessages,
} from './stimulusMessages'

// notes and bend on the channel the module listens on, as the editor's settings say
const noteCh = () => noteChannel(state.settings)
const NOTE_VELOCITY = 100
export const TEST_NOTE_DEFAULT = 57 // A3

const sendAll = (messages: CcMessage[]) => {
  for (const m of messages) MidiIO.sendCC(...m)
}

// sends now; cancel() puts back what the editor holds and re-sends its CRC, so VERIFY stays green
const holdStimulus = (
  setup: CcMessage[],
  restore: () => CcMessage[],
): Runner => {
  sendAll(setup)
  return { cancel: () => putBack(restore()) }
}

const putBack = (messages: CcMessage[]) => {
  sendAll(messages)
  void sendCrc32()
}

export const sendCleanState = () => sendAll(cleanStateCCs())

// what Clean state and the calibration wizard change, back at the editor's values, then the CRC
export const restoreCleanState = () =>
  putBack(cleanStateRestoreMessages(state.settings))

export const holdCleanState = (): Runner => {
  sendCleanState()
  return { cancel: restoreCleanState }
}

// W goes back to Live's scene, or to the PATCH knob
const wBack = (): CcMessage => {
  const { sid } = lastSelected(state.selection)
  const rc = state.settings.rc
  return followUi.live ? followMessage(sid, rc) : releaseMessage()
}

export const holdSinePatch = (): Runner =>
  holdStimulus(sineMessages(state.settings), () => [
    ...sineRestoreMessages(state.patches[state.pid]),
    wBack(),
  ])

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
  MidiIO.sendRaw([0x90 | noteCh(), note & 0x7f, NOTE_VELOCITY])

export const noteOff = (note: number) =>
  MidiIO.sendRaw([0x80 | noteCh(), note & 0x7f, 0])

const sendBend = (v14: number) =>
  MidiIO.sendRaw([0xe0 | noteCh(), v14 & 0x7f, (v14 >> 7) & 0x7f])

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
