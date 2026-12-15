// The instrument preview: the shipped opn2.wasm is Nuked OPN2 exactly, in tune, and never mute.
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { mkdtempSync, readFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import {
  instrumentWrites,
  renderNote,
  YM_CLOCK_HZ,
  YM_SAMPLE_RATE,
  ymPitch,
} from '../src/audio/opn2Core.ts'
import { OP_TO_DIGIT } from '../src/utils/carriers.ts'
import { MANUAL_DIR, manualSources } from './manual-sources.mjs'

const V = 'vendor/nuked-opn2'
const load = async (path) =>
  (await WebAssembly.instantiate(readFileSync(path))).instance.exports
const shipped = await load('src/audio/opn2.wasm')
const library = JSON.parse(readFileSync('src/instruments.json', 'utf8'))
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
const viaWasm = (x) => {
  x.opn2_reset()
  const out = []
  for (const [op, a, b, c] of script)
    if (op === 'w') x.opn2_write(a, b, c)
    else {
      x.opn2_render(a)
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
const native = execFileSync(join(tmp, 'native'), {
  input: script.map((s) => s.join(' ')).join('\n') + '\n',
  encoding: 'utf8',
  maxBuffer: 1 << 24,
})
  .trim()
  .split('\n')
  .map(Number)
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
console.log(`opn2: shipped wasm = native Nuked OPN2, ${native.length} samples`)

try {
  execFileSync('bash', ['scripts/build-opn2.sh'], {
    env: { ...process.env, OPN2_OUT: join(tmp, 'fresh.wasm') },
    stdio: 'pipe',
  })
  assert.deepEqual(
    viaWasm(await load(join(tmp, 'fresh.wasm'))),
    wasmSamples,
    'opn2.wasm is stale: rerun scripts/build-opn2.sh',
  )
  console.log('opn2: shipped wasm matches a fresh build of vendor/')
} catch (e) {
  if (!/no wasm-ld/.test(String(e.stderr ?? ''))) throw e
  console.log('opn2: SKIPPED the fresh-build check: no wasm-ld on this machine')
}

const op = (tl) => ({
  mul: 1,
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

// envelope times scale with the clock: the preview must run the chip at the module's clock, as the manual's labs do
{
  const src = manualSources().modules.get(join(MANUAL_DIR, 'opn2.js'))
  const m = src?.match(/const CHIP_FS = ([\d.e]+) \/ 144/)
  assert.ok(m, 'the manual must declare CHIP_FS in manual-doc/opn2.js')
  assert.equal(YM_CLOCK_HZ, Number(m[1]), 'preview clock = manual clock')
  const { CHIP_FS } = await import('../public/manual-doc/opn2.js')
  assert.equal(
    CHIP_FS,
    YM_CLOCK_HZ / 144,
    'the labs run the chip at the preview clock',
  )
  console.log(`opn2: clock ${YM_CLOCK_HZ} Hz, same as the manual`)
}
