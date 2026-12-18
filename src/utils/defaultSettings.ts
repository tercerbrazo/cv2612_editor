// The editor's settings for a fresh module: the firmware's DEFAULT_SETTINGS, seen from here.
// Pure, so the factory-reset stream can be generated in node and replayed on the firmware.
import { TRANSPOSE_CENTER, TUNING_CENTER } from '../enums.ts'

// staircase: voice v on step v, six steps; the firmware's DEFAULT_SETTINGS and the browser's Set SEQ
export const ONE_VOICE_PER_STEP = {
  sequence: Array.from({ length: 6 }, (_, v) =>
    Array.from({ length: 16 }, (_, j) => (j === v ? 1 : 0)),
  ),
  stp: 5,
}
export const initialSequence = ONE_VOICE_PER_STEP.sequence

export const initialSettings = {
  // mirrors the firmware's DEFAULT_SETTINGS: a fresh editor and a fresh
  // module must agree, or the very first CRC check reads as a mismatch
  lb: 127,
  tr: TRANSPOSE_CENTER,
  pm: 0,
  tu: TUNING_CENTER,
  rc: 16,
  stp: ONE_VOICE_PER_STEP.stp, // firmware DEFAULT_SETTINGS.sequence_steps (last index, 0..5)
  vs: 64,
  portamento: 0,
  pbu: 12,
  pbd: 12,
  mmx: 2,
  mmy: 2,
  mmz: 2,
  qz: 0,
  sp: 0,
  sequence: initialSequence,
}
