// channel_t is the chip's own register bytes: every byte encodeChannel stores (the CRC, the bank)
// equals what the emulator writes to that register, but for detune, kept in the file's 0..6.
import assert from 'node:assert/strict'
import { channelWrites } from '../src/audio/ym2612.js'
import { CHANNEL_PARAMS, OPERATOR_PARAMS } from '../src/enums.ts'
import { encodeChannel } from '../src/utils/channelBytes.ts'
import { getParamMeta } from '../src/utils/paramsHelpers.ts'

let a = 7
const rnd = () => {
  a = (a + 0x6d2b79f5) >>> 0
  let t = a
  t = Math.imul(t ^ (t >>> 15), t | 1)
  t ^= t + Math.imul(t ^ (t >>> 7), t | 61)
  return ((t ^ (t >>> 14)) >>> 0) / 4294967296
}
const value = (p, how) => {
  const { max } = getParamMeta(p)
  return how === 'max'
    ? max
    : how === 'zero'
      ? 0
      : Math.floor(rnd() * (max + 1))
}
const LR = 3
let checked = 0
for (let n = 0; n < 2000; n++) {
  const how = n === 0 ? 'max' : n === 1 ? 'zero' : 'random'
  const inst = {
    ...Object.fromEntries(CHANNEL_PARAMS.map((p) => [p, value(p, how)])),
    operators: [0, 1, 2, 3].map(() =>
      Object.fromEntries(OPERATOR_PARAMS.map((p) => [p, value(p, how)])),
    ),
  }
  const stored = encodeChannel(inst, LR)
  const chip = new Map(channelWrites(inst, 0).map(([, reg, val]) => [reg, val]))
  assert.equal(stored[0], chip.get(0xb0), `FB/AL byte, ${JSON.stringify(inst)}`)
  assert.equal(
    stored[1],
    chip.get(0xb4),
    `LR/AMS/FMS byte: stored 0x${stored[1].toString(16)}, chip 0x${chip.get(0xb4).toString(16)}`,
  )
  inst.operators.forEach((op, i) => {
    const s = stored.slice(2 + i * 6, 8 + i * 6)
    const base = 0x30 + 4 * i
    assert.equal(s[0] & 0x0f, chip.get(base) & 0x0f, `op ${i} MUL`)
    assert.equal(
      (s[0] >> 4) & 7,
      op.det,
      `op ${i} DET stays in the file domain`,
    )
    // channel_t keeps SSG-EG in the spare bits of the D1 (bit 6) and D2 (bits 5-7) bytes
    for (const [k, reg, chipBits] of [
      [1, 0x40, 0xff],
      [2, 0x50, 0xff],
      [3, 0x60, 0xbf],
      [4, 0x70, 0x1f],
      [5, 0x80, 0xff],
    ])
      assert.equal(
        s[k] & chipBits,
        chip.get(base + reg - 0x30),
        `op ${i} register 0x${(base + reg - 0x30).toString(16)}`,
      )
    assert.equal(
      (((s[3] >> 6) & 1) << 3) | (s[4] >> 5),
      chip.get(base + 0x60),
      `op ${i} SSG-EG: stored bits vs register 0x${(base + 0x60).toString(16)}`,
    )
    assert.equal(chip.get(base + 0x60), op.ssg, `op ${i} SSG-EG value`)
  })
  checked++
}
console.log(
  `ok - chip layout: ${checked} instruments (all-max, all-zero, random), channel_t bytes = chip register bytes`,
)
