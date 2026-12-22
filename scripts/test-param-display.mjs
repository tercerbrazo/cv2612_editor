// Slider numbers read as music: ratio for MUL, signed steps for detune; other params stay raw.
import assert from 'node:assert/strict'
import { fileDtToChip } from '../src/audio/ym2612.js'
import { displayParam } from '../src/utils/paramDisplay.ts'

assert.equal(displayParam('mul', 0), '×0.5')
for (let m = 1; m <= 15; m++) assert.equal(displayParam('mul', m), `×${m}`)

// detune 0..7 as files store it (3 = centre, 7 = −0), shown as the chip plays it
const det = [0, 1, 2, 3, 4, 5, 6, 7].map((v) => displayParam('det', v))
assert.deepEqual(det, ['−3', '−2', '−1', '0', '+1', '+2', '+3', '0'])
// the display agrees with what the preview writes to the chip
for (let v = 0; v <= 7; v++) {
  const reg = fileDtToChip(v)
  const steps = (reg >= 4 ? -1 : 1) * (reg & 3) || 0
  assert.equal(
    Number(det[v].replace('−', '-')),
    steps,
    `det ${v} → register ${reg}`,
  )
}

// SSG-EG: 0-7 have the enable bit clear; 8-15 draw the shape (bit 2 attack, 1 alternate, 0 hold)
for (let v = 0; v < 8; v++) assert.equal(displayParam('ssg', v), 'off')
assert.deepEqual(
  [8, 9, 10, 11, 12, 13, 14, 15].map((v) => displayParam('ssg', v)),
  ['\\\\', '\\_', '\\/', '\\‾', '//', '/‾', '/\\', '/_'],
)

for (const id of ['tl', 'ar', 'al', 'fb', 'tr', 'pbu'])
  assert.equal(displayParam(id, 12), '12', `${id} stays raw`)

console.log(
  'ok - param display: mul as ratio, det as signed steps, SSG-EG as its shape, the rest raw',
)
