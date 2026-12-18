// The instrument preview: the shipped opn2.wasm is Nuked OPN2 exactly, in tune, and never mute.
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { mkdtempSync, readFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import {
  instrumentWrites,
  PREVIEW_NOTES,
  PREVIEW_STEP_S,
  renderKitPreview,
  renderNote,
  renderPreview,
  YM_CLOCK_HZ,
  YM_SAMPLE_RATE,
  ymPitch,
} from '../src/audio/opn2Core.ts'
import { momentaryMax, TARGET_LUFS } from '../src/audio/ym2612.js'
import { OP_TO_DIGIT } from '../src/utils/carriers.ts'
import { factoryLibrary } from '../src/utils/persist.ts'
import { CONCERT_MUL } from '../src/utils/pitchModel.gen.ts'
import { presetChannels } from '../src/utils/scenePresets.ts'
import { FACTORY_JSON, FACTORY_SOUNDS } from './factory-bank.mjs'

const V = 'vendor/nuked-opn2'
const load = async (path) =>
  (await WebAssembly.instantiate(readFileSync(path))).instance.exports
const shipped = await load('src/audio/opn2.wasm')
const library = FACTORY_SOUNDS
assert.ok(
  library.length > 40,
  `instruments.json has ${library.length} instruments`,
)
const chimes = library.find((i) => i.name === 'Chimes B')

// one register script, run through any build: the raw samples it produces
const { fnum, block } = ymPitch(261.63)
const script = [
  ...instrumentWrites(chimes).map(([r, v]) => ['w', 0, r, v]),
  ['w', 0, 0xa4, (block << 3) | (fnum >> 8)],
  ['w', 0, 0xa0, fnum & 0xff],
  ['w', 0, 0x28, 0xf0],
  ['r', 6000],
  ['w', 0, 0x28, 0x00],
  ['r', 3000],
]
// the same, through the write queue the labs use: writes land between samples instead of skipping them
const streamed = script.map(([op, ...args]) => [
  { w: 'q', r: 's' }[op],
  ...args,
])
const viaWasm = (x, steps = script) => {
  x.opn2_reset()
  const out = []
  for (const [op, a, b, c] of steps)
    if (op === 'w') x.opn2_write(a, b, c)
    else if (op === 'q') assert.ok(x.opn2_queue(a, b, c), 'opn2_queue full')
    else {
      x[op === 'r' ? 'opn2_render' : 'opn2_stream'](a)
      out.push(...new Int16Array(x.memory.buffer, x.opn2_buffer(), a))
    }
  return out
}
const wasmSamples = viaWasm(shipped)

const tmp = mkdtempSync(join(tmpdir(), 'opn2-'))
execFileSync('cc', [
  '-O2',
  '-o',
  join(tmp, 'native'),
  `${V}/ym3438.c`,
  `${V}/shim/opn2.c`,
  `${V}/shim/native.c`,
])
const runNative = (steps) =>
  execFileSync(join(tmp, 'native'), {
    input: `${steps.map((s) => s.join(' ')).join('\n')}\n`,
    encoding: 'utf8',
    maxBuffer: 1 << 24,
  })
    .trim()
    .split('\n')
    .map(Number)
const native = runNative(script)
assert.equal(
  native.length,
  wasmSamples.length,
  'native and wasm rendered the same number of samples',
)
assert.ok(
  native.some((v) => v !== 0),
  'the native build is not mute',
)
assert.deepEqual(
  wasmSamples,
  native,
  'opn2.wasm must render exactly what the same C does natively',
)
{
  const queued = viaWasm(shipped, streamed)
  assert.deepEqual(queued, runNative(streamed), 'opn2_stream: wasm = native')
  assert.notDeepEqual(
    queued,
    wasmSamples,
    'the queue changes timing, so the two paths must differ',
  )
  assert.ok(
    queued.some((v) => v !== queued[0]),
    'the streamed note is not mute',
  )
}
console.log(
  `opn2: shipped wasm = native Nuked OPN2, ${native.length} samples, direct and queued writes`,
)

try {
  execFileSync('bash', ['scripts/build-opn2.sh'], {
    env: { ...process.env, OPN2_OUT: join(tmp, 'fresh.wasm') },
    stdio: 'pipe',
  })
  assert.deepEqual(
    [
      ...viaWasm(await load(join(tmp, 'fresh.wasm'))),
      ...viaWasm(await load(join(tmp, 'fresh.wasm')), streamed),
    ],
    [...wasmSamples, ...viaWasm(shipped, streamed)],
    'opn2.wasm is stale: rerun scripts/build-opn2.sh',
  )
  console.log('opn2: shipped wasm matches a fresh build of vendor/')
} catch (e) {
  if (!/no wasm-ld/.test(String(e.stderr ?? ''))) throw e
  console.log('opn2: SKIPPED the fresh-build check: no wasm-ld on this machine')
}

const op = (tl) => ({
  mul: CONCERT_MUL,
  tl,
  ar: 31,
  d1: 0,
  sl: 0,
  d2: 0,
  rr: 15,
  am: 0,
  rs: 0,
  det: 0,
})
const sine = {
  al: 7,
  fb: 0,
  ams: 0,
  fms: 0,
  operators: [op(0), op(127), op(127), op(127)],
}
for (const [note, hz] of [
  [48, 130.81],
  [69, 440],
]) {
  const s = renderNote(shipped, sine, note)
  const a = Math.round(0.5 * YM_SAMPLE_RATE),
    b = Math.round(1.5 * YM_SAMPLE_RATE)
  let up = 0
  for (let i = a + 1; i < b; i++) if (s[i - 1] < 0 && s[i] >= 0) up++
  assert.ok(
    Math.abs(up - hz) <= 1.5,
    `MIDI ${note}: ${up} Hz measured, ${hz} expected`,
  )
}
console.log('opn2: C3 and A4 in tune at the module clock')

const mute = library
  .filter((inst) => {
    const s = renderNote(shipped, inst, 48, 0.5, 0)
    return !s.some((v) => Math.abs(v) > 0.003)
  })
  .map((i) => i.name)
assert.deepEqual(mute, [], `instruments that preview silent: ${mute}`)
console.log(`opn2: all ${library.length} instruments sound`)

{
  // the ▶ phrase: each note in tune, every instrument at the same loudness
  const s = renderPreview(shipped, sine)
  PREVIEW_NOTES.forEach((note, k) => {
    const a = Math.round((k * PREVIEW_STEP_S + 0.05) * YM_SAMPLE_RATE),
      b = Math.round((k * PREVIEW_STEP_S + 0.35) * YM_SAMPLE_RATE)
    let up = 0
    for (let i = a + 1; i < b; i++) if (s[i - 1] < 0 && s[i] >= 0) up++
    const hz = up / ((b - a) / YM_SAMPLE_RATE),
      want = 440 * 2 ** ((note - 69) / 12)
    assert.ok(
      Math.abs(hz - want) < 4,
      `preview note ${k + 1}: ${hz.toFixed(1)} Hz, MIDI ${note} is ${want.toFixed(1)}`,
    )
  })
  const off = library
    .map((inst) => [
      inst.name,
      momentaryMax(renderPreview(shipped, inst), YM_SAMPLE_RATE),
    ])
    .filter(([, l]) => Math.abs(l - TARGET_LUFS) > 1)
  assert.deepEqual(
    off.map(([n, l]) => `${n} ${l.toFixed(1)} LUFS`),
    [],
    `previews more than 1 dB from ${TARGET_LUFS} LUFS`,
  )
  console.log(
    `opn2: the preview plays MIDI ${PREVIEW_NOTES.join(' ')} in tune; all ${library.length} instruments within 1 dB of ${TARGET_LUFS} LUFS`,
  )
}

// a kit's ▶: voice k alone on its channel, silent before k steps and sounding after; the kit levelled.
// Measured from the first sample: the chip's six open channels sit at a DC offset
{
  const KITS = JSON.parse(readFileSync('src/scenePresets.json', 'utf8'))
  const lib = factoryLibrary(FACTORY_JSON)
  const mute = (v) => ({
    ...v,
    operators: v.operators.map((o) => ({ ...o, tl: 127 })),
  })
  const peak = (s, a, b) => {
    let m = 0
    for (
      let i = Math.round(a * YM_SAMPLE_RATE);
      i < Math.min(s.length, Math.round(b * YM_SAMPLE_RATE));
      i++
    )
      m = Math.max(m, Math.abs(s[i] - s[0]))
    return m
  }
  const wrong = []
  for (const kit of KITS.scenes) {
    const voices = presetChannels(KITS, kit.name, lib)
    const level = momentaryMax(
      renderKitPreview(shipped, voices),
      YM_SAMPLE_RATE,
    )
    if (Math.abs(level - TARGET_LUFS) > 1)
      wrong.push(`${kit.name} ${level.toFixed(1)} LUFS`)
    voices.forEach((_, k) => {
      const solo = renderKitPreview(
        shipped,
        voices.map((v, j) => (j === k ? v : mute(v))),
      )
      const before = peak(solo, 0, k * PREVIEW_STEP_S)
      const after = peak(solo, k * PREVIEW_STEP_S, solo.length / YM_SAMPLE_RATE)
      if (before > 0.003 || after < 0.01)
        wrong.push(
          `${kit.name} voice ${k + 1}: peak ${before.toFixed(3)} before its step, ${after.toFixed(3)} after`,
        )
    })
  }
  assert.deepEqual(wrong, [], 'kit previews off')
  console.log(
    `opn2: ${KITS.scenes.length} kit previews play voices 1-6 in turn, ${PREVIEW_STEP_S} s apart, within 1 dB of ${TARGET_LUFS} LUFS`,
  )
}

// YM2612 register map: operator slots S1/S3/S2/S4 at +0/+4/+8/+C (datasheet); the editor numbers them via OP_TO_DIGIT
{
  const SLOT_OFFSET = { 1: 0x0, 3: 0x4, 2: 0x8, 4: 0xc }
  const probe = {
    al: 0,
    fb: 0,
    ams: 0,
    fms: 0,
    operators: [0, 1, 2, 3].map((i) => ({
      mul: i + 1,
      tl: 0,
      ar: 0,
      d1: 0,
      sl: 0,
      d2: 0,
      rr: 0,
      am: 0,
      rs: 0,
      det: 0,
    })),
  }
  const mulReg = Object.fromEntries(
    instrumentWrites(probe)
      .filter(([r]) => r >= 0x30 && r <= 0x3f)
      .map(([r, v]) => [r, v & 15]),
  )
  for (let i = 0; i < 4; i++)
    assert.equal(
      mulReg[0x30 + SLOT_OFFSET[OP_TO_DIGIT[i]]],
      i + 1,
      `editor op ${i} (S${OP_TO_DIGIT[i]}) must land on its slot register`,
    )
  console.log('opn2: operators land on their datasheet slots')
}

// envelope times scale with the clock: the tutorial's labs load the same engine, so the same clock
{
  const manual = await import('../public/manual-doc/ym2612.js')
  assert.equal(manual.YM_CLOCK_HZ, YM_CLOCK_HZ, 'preview clock = manual clock')
  assert.equal(manual.YM_SAMPLE_RATE, YM_SAMPLE_RATE)
  console.log(`opn2: clock ${YM_CLOCK_HZ} Hz, same as the manual`)
}
