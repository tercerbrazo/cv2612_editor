// The module and the preview play the same note: a sine at the firmware's concert MUL, rendered through
// Nuked OPN2 once with the firmware's block/fnum and once with the preview's, lands within the table trim.
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import {
  channelWrites,
  keyWrite,
  makeChip,
  midiToHz,
  pitchWrites,
  renderSound,
  YM_SAMPLE_RATE,
  ymPitch,
} from '../src/audio/ym2612.js'
import {
  CLOCK_TRIM,
  CONCERT_MUL,
  CV_BLOCK_FNUM,
  CV_MAX,
  CV_NOTE_OFFSET,
  CV_PER_SEMITONE,
  FNUM_SHIFT,
} from '../src/utils/pitchModel.gen.ts'
import { FACTORY_SOUNDS } from './factory-bank.mjs'

const NOTES = [24, 36, 48, 60, 69, 72, 84, 96, 108]
const TRIM_CENTS = -1200 * Math.log2(CLOCK_TRIM)
const SLACK_CENTS = 2
const off = {
  mul: 1,
  tl: 127,
  ar: 31,
  d1: 0,
  sl: 0,
  rr: 15,
  am: 0,
  rs: 0,
  det: 3,
  d2: 0,
}
const sine = {
  al: 7,
  fb: 0,
  ams: 0,
  fms: 0,
  operators: [{ ...off, tl: 0, mul: CONCERT_MUL }, off, off, off],
}

const chip = makeChip(
  (await WebAssembly.instantiate(readFileSync('src/audio/opn2.wasm'))).instance
    .exports,
)
const cents = (a, b) => 1200 * Math.log2(a / b)

// rising zero crossings, linearly interpolated, over the held part of the note
function f0(x) {
  const ups = []
  for (let i = Math.round(0.1 * YM_SAMPLE_RATE); i < x.length; i++)
    if (x[i - 1] < 0 && x[i] >= 0)
      ups.push(i - 1 + -x[i - 1] / (x[i] - x[i - 1]))
  assert.ok(ups.length > 10, `only ${ups.length} cycles rendered`)
  return ((ups.length - 1) * YM_SAMPLE_RATE) / (ups.at(-1) - ups[0])
}

const play = ({ fnum, block }) =>
  f0(
    renderSound(
      chip,
      {
        writes: [
          ...channelWrites(sine, 0),
          ...pitchWrites(0, fnum, block),
          keyWrite(0, true),
        ],
      },
      1.1,
    ),
  )

const moduleRegs = (note) => {
  const reg =
    CV_BLOCK_FNUM[Math.min(CV_MAX, (note - CV_NOTE_OFFSET) * CV_PER_SEMITONE)]
  return { fnum: reg & ((1 << FNUM_SHIFT) - 1), block: reg >> FNUM_SHIFT }
}

let checks = 0
for (const note of NOTES) {
  const mod = play(moduleRegs(note))
  const prev = play(ymPitch(midiToHz(note)))
  const vsConcert = cents(mod, midiToHz(note))
  const vsPreview = cents(mod, prev)
  assert.ok(
    Math.abs(vsConcert - TRIM_CENTS) < SLACK_CENTS,
    `note ${note}: the module plays ${mod.toFixed(2)} Hz at MUL ${CONCERT_MUL}, ${vsConcert.toFixed(1)} c from concert (table trim ${TRIM_CENTS.toFixed(1)} c)`,
  )
  assert.ok(
    Math.abs(vsPreview) < Math.abs(TRIM_CENTS) + SLACK_CENTS,
    `note ${note}: module ${mod.toFixed(2)} Hz vs preview ${prev.toFixed(2)} Hz = ${vsPreview.toFixed(1)} c`,
  )
  checks += 2
}
assert.equal(
  CONCERT_MUL,
  1,
  'MUL 1 plays the note in every YM2612 tool the editor imports from',
)
const init = FACTORY_SOUNDS.find((i) => i.name === 'Init')
assert.deepEqual(
  init.operators.map((o) => o.mul),
  [CONCERT_MUL, CONCERT_MUL, CONCERT_MUL, CONCERT_MUL],
  'Init is the plain sine on the note: the Tuning check measures it against its test tone',
)
console.log(
  `module pitch: ${NOTES.length} notes, ${checks + 2} checks, module = preview = concert at MUL ${CONCERT_MUL}`,
)
