// The firmware's pitch model, so the editor can say which frequency the module writes for a MIDI note.
import { chipHz } from '../audio/ym2612.js'
import {
  CENTS_PER_COUNT,
  CLOCK_TRIM,
  CV_BLOCK_FNUM,
  CV_MAX,
  CV_NOTE_OFFSET,
  CV_PER_OCTAVE,
  CV_PER_SEMITONE,
  FNUM_SHIFT,
  PITCH_REST_DEADBAND,
} from './pitchModel.gen.ts'

export {
  CENTS_PER_COUNT,
  CV_NOTE_OFFSET,
  CV_PER_OCTAVE,
  CV_PER_SEMITONE,
  PITCH_REST_DEADBAND,
}

// what the trim alone does to every note of a module with a nominal 16 MHz resonator
export const TABLE_TRIM_CENTS = -1200 * Math.log2(CLOCK_TRIM)
// the chip's MUL that plays the table's frequency: one octave below with MUL 1
export const CONCERT_MUL = 2

export const noteCv = (note: number): number =>
  Math.min(CV_MAX, Math.max(0, (note - CV_NOTE_OFFSET) * CV_PER_SEMITONE))

export function packCv(cv: number): { fnum: number; block: number } {
  const reg = CV_BLOCK_FNUM[Math.min(CV_MAX, Math.max(0, Math.round(cv)))]
  return { fnum: reg & ((1 << FNUM_SHIFT) - 1), block: reg >> FNUM_SHIFT }
}

// the frequency a nominal module plays for a pitch cv, through an operator at MUL `mul`
export const moduleHz = (cv: number, mul = CONCERT_MUL): number => {
  const { fnum, block } = packCv(cv)
  return chipHz(fnum, block) * (mul === 0 ? 0.5 : mul)
}
