// The firmware's pitch model (src/module_pitch.cpp, utils.cpp, YM2612.cpp set_frequency), so the
// editor can say which frequency the module writes for a MIDI note. Constants: tools/pitch_constants.py.
import { chipHz } from '../audio/ym2612.js'

export const CV_NOTE_OFFSET = 12
export const CV_PER_SEMITONE = 8
export const CV_PER_OCTAVE = CV_PER_SEMITONE * 12
export const CENTS_PER_COUNT = 100 / CV_PER_SEMITONE
// pitch_deviation(): a V/OCT reading within this many counts of the stored rest counts as 0
export const PITCH_REST_DEADBAND = 1

// Hz per table unit: the datasheet clock formula times the firmware's measured-chip trim
const CLOCK_TRIM = 0.9966055
const K = (8e6 / (144 * 2 ** 19)) * CLOCK_TRIM
const F_C0 = 440 * 2 ** ((CV_NOTE_OFFSET - 69) / 12)
const Q = 6
const FNUM_MIN = 1024
const FNUM_MAX = 2047
const BLOCK_MAX = 7
const CV_MAX = 1023

// what the trim alone does to every note of a module with a nominal 16 MHz resonator
export const TABLE_TRIM_CENTS = -1200 * Math.log2(CLOCK_TRIM)
// the chip's MUL that plays the table's frequency: one octave below with MUL 1
export const CONCERT_MUL = 2

const FNUM_BASE = Array.from({ length: CV_PER_OCTAVE + 1 }, (_, frac) =>
  Math.round(((F_C0 * 2 ** (frac / CV_PER_OCTAVE)) / K) * (1 << Q)),
)

export const noteCv = (note: number): number =>
  Math.min(CV_MAX, Math.max(0, (note - CV_NOTE_OFFSET) * CV_PER_SEMITONE))

export function packCv(cv: number): { fnum: number; block: number } {
  const c = Math.min(CV_MAX, Math.max(0, Math.round(cv)))
  const oct = Math.floor(c / CV_PER_OCTAVE)
  let v = FNUM_BASE[c - oct * CV_PER_OCTAVE] * 2 ** oct
  let block = 1
  while (v >= (FNUM_MAX + 1) * (1 << Q) && block < BLOCK_MAX) {
    v = Math.floor(v / 2)
    block++
  }
  while (v < FNUM_MIN * (1 << Q) && block > 0) {
    v *= 2
    block--
  }
  let fnum = (v + (1 << (Q - 1))) >> Q
  if (fnum > FNUM_MAX) {
    if (block < BLOCK_MAX) {
      block++
      fnum = FNUM_MIN
    } else fnum = FNUM_MAX
  }
  return { fnum, block }
}

// the frequency a nominal module plays for a pitch cv, through an operator at MUL `mul`
export const moduleHz = (cv: number, mul = CONCERT_MUL): number => {
  const { fnum, block } = packCv(cv)
  return chipHz(fnum, block) * (mul === 0 ? 0.5 : mul)
}
