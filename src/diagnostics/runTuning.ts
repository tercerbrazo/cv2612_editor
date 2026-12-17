// One pass of the tuning check against the module: send a sound, play the notes, record, restore.
import { sendCrc32, state } from '../context'
import MidiIO from '../midi-io'
import type { SoundPatch } from '../utils/syncMessages'
import { type Input, levelDb } from './capture'
import { db, deliveredRate, estimatePitch, rmsOf } from './pitch'
import {
  type CaptureInfo,
  type NoteReading,
  noteChannel,
  quietMessages,
  restoreMessages,
  setupMessages,
  TEST_NOTES,
  TIMING,
} from './tuning'

const sleep = (ms: number, signal?: AbortSignal) =>
  new Promise<void>((resolve, reject) => {
    const t = setTimeout(resolve, ms)
    signal?.addEventListener('abort', () => {
      clearTimeout(t)
      reject(new DOMException('cancelled', 'AbortError'))
    })
  })

const VELOCITY = 100

// The loudest channel carries the pitch; the others only report their level.
function readNote(
  note: number,
  chans: Float32Array[],
  sampleRate: number,
  noise: number[],
): NoteReading {
  const levels = chans.map(levelDb)
  const loud = levels.indexOf(Math.max(...levels))
  const est = estimatePitch(chans[loud], sampleRate)
  const snrDb = db(
    (rmsOf(chans[loud]) || 1e-9) / (10 ** (noise[loud] / 20) || 1e-9),
  )
  return est.ok
    ? {
        note,
        hz: est.hz,
        spreadCents: est.spreadCents,
        snrDb,
        levelsDb: levels,
      }
    : {
        note,
        hz: null,
        spreadCents: 0,
        snrDb,
        levelsDb: levels,
        reason: est.reason,
      }
}

export type Pass = { readings: NoteReading[]; capture: CaptureInfo }

// The editor state is read, never written: the sound goes out from `sound`, and every
// message it changed goes back from `state` when the pass ends, however it ends.
export async function runPass(
  input: Input,
  sound: SoundPatch,
  progress: (text: string) => void,
  signal: AbortSignal,
): Promise<Pass> {
  const ch = noteChannel(state.settings)
  const t0 = input.clockPoints().length
  const quiet = () => {
    for (const m of quietMessages(ch)) MidiIO.sendRaw(m)
  }
  try {
    progress('Listening to the input with no note playing…')
    const silence = await input.record(TIMING.silenceMs, signal)
    const noise = silence.map(levelDb)
    progress('Sending the test sound to the module…')
    for (const [c, cc, v] of setupMessages(sound)) MidiIO.sendCC(c, cc, v)
    await MidiIO.whenIdle()
    quiet()
    const readings: NoteReading[] = []
    for (const note of TEST_NOTES) {
      signal.throwIfAborted()
      progress(`Playing note ${readings.length + 1} of ${TEST_NOTES.length}…`)
      MidiIO.sendRaw([0x90 | ch, note, VELOCITY])
      await sleep(TIMING.settleMs, signal)
      const rec = await input.record(TIMING.measureMs, signal)
      MidiIO.sendRaw([0x80 | ch, note, 0])
      readings.push(readNote(note, rec, input.sampleRate, noise))
      await sleep(TIMING.gapMs, signal)
    }
    return {
      readings,
      capture: {
        sampleRate: input.sampleRate,
        deviceRate: input.deviceRate,
        deliveredRate: deliveredRate(input.clockPoints().slice(t0)),
        noiseDb: noise,
      },
    }
  } finally {
    quiet()
    progress('Putting your sound back…')
    for (const [c, cc, v] of restoreMessages(state)) MidiIO.sendCC(c, cc, v)
    await MidiIO.whenIdle()
    await sendCrc32()
  }
}
