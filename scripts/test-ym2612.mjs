// The shared chip engine (src/audio/ym2612.js): its envelope model against the emulator, the resampler, the loudness meter.
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import * as Y from '../src/audio/ym2612.js'
import { CARRIER_OPS, OP_TO_DIGIT } from '../src/utils/carriers.ts'

const wasm = (
  await WebAssembly.instantiate(readFileSync('src/audio/opn2.wasm'))
).instance.exports
const chip = Y.makeChip(wasm)
const OFF = {
  ar: 31,
  d1: 0,
  sl: 0,
  d2: 0,
  rr: 15,
  tl: 127,
  mul: 1,
  det: 0,
  rs: 0,
  am: 0,
}

// --- envelope: the JS port against the emulator's own EG output, sample by sample ---
// ±24 samples (0.43 ms): the model starts from a timer read a few EG ticks before the chip latches the key
const EG_TIME_SLACK = 24
// 1 step = 0.094 dB, the chip's own resolution; the rest of the error budget is timing
const EG_LEVEL_SLACK = 1
const EG_CASES = [
  [{ tl: 4, ar: 20, d1: 9, sl: 5, d2: 4, rr: 7, rs: 1 }, 60],
  [{ tl: 0, ar: 31, d1: 8, sl: 4, d2: 3, rr: 6 }, 57],
  [{ tl: 10, ar: 10, d1: 12, sl: 8, d2: 0, rr: 9 }, 45],
  [{ tl: 0, ar: 18, d1: 5, sl: 15, d2: 0, rr: 15, rs: 3 }, 81],
  [{ tl: 0, ar: 0 }, 57],
  [{ tl: 20, ar: 31, d1: 0, sl: 0, rr: 3, rs: 2 }, 69],
  [{ tl: 0, ar: 5, d1: 2, sl: 10, d2: 1, rr: 1, rs: 3 }, 96],
  [{ tl: 30, ar: 28, d1: 25, sl: 2, d2: 20, rr: 12, rs: 0 }, 30],
]
const GATE = Math.round(1.0 * Y.YM_SAMPLE_RATE),
  TOTAL = Math.round(1.6 * Y.YM_SAMPLE_RATE)

// key on with the instrument already written; the chip's EG output for S1 of channel 1, per sample
function chipEnvelope(op, note) {
  const inst = { al: 7, fb: 0, ams: 0, fms: 0, operators: [op, OFF, OFF, OFF] }
  const { fnum, block } = Y.ymPitch(Y.midiToHz(note))
  chip.reset()
  chip.write([...Y.channelWrites(inst, 0), ...Y.pitchWrites(0, fnum, block)])
  const one = new Float32Array(1),
    audio = new Float32Array(TOTAL),
    eg = new Int16Array(TOTAL)
  while (chip.pending()) chip.render(one)
  const timer = chip.egTimer()
  chip.write([Y.keyWrite(0, true)])
  for (let i = 0; i < TOTAL; i++) {
    if (i === GATE) chip.write([Y.keyWrite(0, false)])
    chip.render(audio, i, 1)
    eg[i] = wasm.opn2_eg_out(0)
  }
  return { audio, eg, timer, kcode: Y.kcodeOf(fnum, block), fnum, block }
}
function modelEnvelope(op, kcode, timer) {
  const g = { timer: (timer + 2) & 0xfff },
    e = Y.egNew(op, kcode),
    out = new Int16Array(TOTAL)
  let q = timer >> 12
  e.kon = true
  for (let i = 0; i < TOTAL; i++) {
    if (i === GATE) e.kon = false
    q = (q + 1) % 3
    if (q === 0) Y.egTick(g, [e])
    out[i] = Y.egAttenuation(e)
  }
  return out
}
let samples = 0,
  moving = 0
for (const [o, note] of EG_CASES) {
  const op = { ...OFF, ...o },
    c = chipEnvelope(op, note),
    m = modelEnvelope(op, c.kcode, c.timer)
  let worst = 0,
    at = -1
  for (let i = EG_TIME_SLACK; i < TOTAL - EG_TIME_SLACK; i++) {
    let d = Infinity
    for (let k = -EG_TIME_SLACK; k <= EG_TIME_SLACK; k++)
      d = Math.min(d, Math.abs(m[i + k] - c.eg[i]))
    if (d > worst) [worst, at] = [d, i]
    if (c.eg[i] !== c.eg[i - 1]) moving++
  }
  samples += TOTAL
  const changes = c.eg.reduce(
    (n, v, i) => n + (i && v !== c.eg[i - 1] ? 1 : 0),
    0,
  )
  if (op.ar === 0)
    assert.ok(
      c.eg.every((v) => v === 1023),
      'ar 0: the chip never starts the note',
    )
  else
    assert.ok(
      changes > 100,
      `EG case ${JSON.stringify(o)} barely moves (${changes} changes): it tests nothing`,
    )
  assert.ok(
    worst <= EG_LEVEL_SLACK,
    `EG ${JSON.stringify(o)} note ${note}: model off by ${worst} steps at ${(at / Y.YM_SAMPLE_RATE).toFixed(3)} s (chip ${c.eg[at]})`,
  )
}
console.log(
  `ym2612: EG model = emulator's EG within ${EG_LEVEL_SLACK} step (${(EG_LEVEL_SLACK * Y.ATT_DB).toFixed(3)} dB) and ${((EG_TIME_SLACK / Y.YM_SAMPLE_RATE) * 1000).toFixed(2)} ms, ${EG_CASES.length} notes, ${samples} samples, ${moving} level changes`,
)

// --- the same envelope as heard: output amplitude per window against the model, down to AUDIBLE_FLOOR_DB ---
// below about -12 dB the emulated DAC's ladder effect lifts the output (+0.4 dB at -12, +1.9 at -24): the drawings show the EG
const AUDIBLE_FLOOR_DB = -12
const AUDIBLE_SLACK_DB = 0.6
{
  const full = (() => {
    const c = chipEnvelope({ ...OFF, tl: 0, rr: 15 }, 57)
    return c
  })()
  const demod = (c, a, n) => {
    const w = (2 * Math.PI * Y.chipHz(c.fnum, c.block)) / Y.YM_SAMPLE_RATE
    let dc = 0,
      re = 0,
      im = 0
    for (let i = a; i < a + n; i++) dc += c.audio[i] / n
    for (let i = a; i < a + n; i++) {
      re += (c.audio[i] - dc) * Math.cos(w * i)
      im += (c.audio[i] - dc) * Math.sin(w * i)
    }
    return (2 * Math.hypot(re, im)) / n
  }
  const period = (c) => Y.YM_SAMPLE_RATE / Y.chipHz(c.fnum, c.block)
  const ref = demod(full, 20000, Math.round(10 * period(full)))
  let checked = 0,
    worst = 0
  for (const [o, note] of EG_CASES) {
    const op = { ...OFF, ...o },
      c = chipEnvelope(op, note),
      m = modelEnvelope(op, c.kcode, c.timer)
    const n = Math.round(
      Math.max(1, Math.round(0.004 * Y.chipHz(c.fnum, c.block))) * period(c),
    )
    for (let a = EG_TIME_SLACK; a + n < TOTAL - EG_TIME_SLACK; a += n) {
      let lin = 0
      for (let i = a; i < a + n; i++) lin += 10 ** ((-m[i] * Y.ATT_DB) / 20) / n
      const model = 20 * Math.log10(lin)
      // only steady windows: a window the envelope crosses by more than 1 dB is a slope, not a level
      if (
        model < AUDIBLE_FLOOR_DB ||
        Math.abs(m[a] - m[a + n - 1]) * Y.ATT_DB > 1
      )
        continue
      const heard = 20 * Math.log10(demod(c, a, n) / ref)
      worst = Math.max(worst, Math.abs(heard - model))
      checked++
    }
  }
  assert.ok(checked > 100, `only ${checked} audible windows checked`)
  assert.ok(
    worst <= AUDIBLE_SLACK_DB,
    `heard envelope off the model by ${worst.toFixed(2)} dB above ${AUDIBLE_FLOOR_DB} dB`,
  )
  console.log(
    `ym2612: heard envelope = model within ${worst.toFixed(2)} dB above ${AUDIBLE_FLOOR_DB} dB (${checked} windows)`,
  )
}

// --- what the curve drawn from envelopeCurve says, against the datasheet's rules ---
{
  const k = Y.kcodeOf(1024, 3)
  const curve = (o, gateS = 99) =>
    Y.envelopeCurve(
      { ...OFF, ...o },
      { kcode: k, gateS, totalS: 8, perS: 1000 },
    ).db
  const fall = (o, db) => {
    const c = curve({ sl: 15, ...o }),
      p = c.findIndex((v) => v < 1)
    return c.findIndex((v, i) => i > p && v >= db) / 1000
  }
  assert.ok(
    curve({ ar: 0, tl: 0 }).every((v) => v >= 95),
    'ar 0: the note never starts',
  )
  assert.ok(
    curve({ ar: 31, d1: 0, tl: 0 })
      .slice(10)
      .every((v) => v === 0),
    'd1 0: holds the peak',
  )
  const ratio = fall({ tl: 0, d1: 10 }, 20) / fall({ tl: 0, d1: 12 }, 20)
  assert.ok(
    Math.abs(ratio - 2) < 0.1,
    `d1 +2 halves the decay time: ratio ${ratio}`,
  )
  const sl = curve({ tl: 0, d1: 20, sl: 4 })
  assert.ok(Math.abs(sl[2000] - 12) < 0.2, `sl 4 holds at -12 dB: ${sl[2000]}`)
  assert.ok(Math.abs(curve({ tl: 8 })[3000] - 6) < 1e-9, 'tl 8 is -6 dB')
  const rel = curve({ tl: 0, rr: 8 }, 1)
  assert.ok(
    rel[900] === 0 && rel[1500] > 20,
    'key off at gateS starts the release',
  )
  console.log(
    'ym2612: drawn curves follow ar 0, d1 0, d1 +2 = half, sl 3 dB, tl 0.75 dB, release at the gate',
  )
}

// --- register layout shared with the editor ---
assert.deepEqual(OP_TO_DIGIT, { 0: '1', 1: '3', 2: '2', 3: '4' })
{
  // the chip's own answer: Nuked's fm_algorithm "Out" rows, one per slot in register order
  const src = readFileSync(
    new URL('../vendor/nuked-opn2/ym3438.c', import.meta.url),
    'utf8',
  )
  const out = [...src.matchAll(/\{([ 0-9,]+)\}\s*\/\* Out/g)].map((m) =>
    m[1].split(',').map(Number),
  )
  assert.equal(
    out.length,
    4,
    `Nuked's fm_algorithm should have 4 Out rows, found ${out.length}`,
  )
  for (let al = 0; al < 8; al++)
    assert.deepEqual(
      CARRIER_OPS[al],
      [0, 1, 2, 3].filter((op) => out[op][al]),
      `algorithm ${al}: the editor's carriers differ from what Nuked sends to the output`,
    )
}

// --- resampler: flat passband, the chip's content above the page's Nyquist filtered out ---
{
  const tone = (hz, fsIn, fsOut, seconds = 0.5) => {
    const rs = Y.makeResampler(fsIn, fsOut)
    let t = 0
    const pull = (n) => {
      const b = new Float32Array(n)
      for (let i = 0; i < n; i++)
        b[i] = Math.sin((2 * Math.PI * hz * t++) / fsIn)
      return b
    }
    const out = new Float32Array(Math.round(seconds * fsOut)),
      blk = new Float32Array(128)
    for (let a = 0; a + 128 <= out.length; a += 128) {
      rs.process(blk, pull)
      out.set(blk, a)
    }
    const s = out.subarray(Math.round(0.1 * fsOut))
    let e = 0
    for (const v of s) e += v * v
    return 20 * Math.log10(Math.sqrt((2 * e) / s.length))
  }
  for (const fsOut of [44100, 48000, 96000]) {
    for (const hz of [100, 1000, 10000, 18000]) {
      const g = tone(hz, Y.YM_SAMPLE_RATE, fsOut)
      assert.ok(
        Math.abs(g) < 0.1,
        `resampler to ${fsOut}: ${hz} Hz passes at ${g.toFixed(3)} dB`,
      )
    }
  }
  for (const fsOut of [44100, 48000]) {
    const alias = tone(fsOut / 2 + 2500, Y.YM_SAMPLE_RATE, fsOut)
    assert.ok(
      alias < -60,
      `resampler to ${fsOut}: ${fsOut / 2 + 2500} Hz folds back at only ${alias.toFixed(1)} dB`,
    )
  }
  console.log(
    'ym2612: resampler flat within 0.1 dB to 18 kHz, aliases below -60 dB at 44.1 and 48 kHz',
  )
}

// --- loudness: ITU-R BS.1770-4 Tables 1 and 2 give the K filter at 48 kHz; a 0 dBFS 997 Hz sine is -3.01 LKFS ---
{
  const [shelf, hp] = Y.kWeighting(48000)
  const BS1770_SHELF = [
    1.53512485958697, -2.69169618940638, 1.19839281085285, -1.69065929318241,
    0.73248077421585,
  ]
  const BS1770_HP = [1, -2, 1, -1.99004745483398, 0.99007225036621]
  for (const [i, v] of shelf.entries())
    assert.ok(
      Math.abs(v - BS1770_SHELF[i]) < 1e-8,
      `K shelf coefficient ${i}: ${v}`,
    )
  for (const [i, v] of hp.entries())
    assert.ok(
      Math.abs(v - BS1770_HP[i]) < 1e-8,
      `K high-pass coefficient ${i}: ${v}`,
    )
  for (const fs of [48000, Y.YM_SAMPLE_RATE]) {
    const x = new Float32Array(fs)
    for (let i = 0; i < fs; i++) x[i] = Math.sin((2 * Math.PI * 997 * i) / fs)
    const l = Y.momentaryMax(x, fs)
    assert.ok(
      Math.abs(l + 3.01) < 0.05,
      `0 dBFS 997 Hz at ${fs} Hz reads ${l.toFixed(3)} LUFS, BS.1770 says -3.01`,
    )
  }
  // a 0.2 s burst fills half of the 0.4 s window: 3 dB under the steady tone
  const burst = new Float32Array(96000)
  for (let i = 48000; i < 48000 + 9600; i++)
    burst[i] = Math.sin((2 * Math.PI * 997 * i) / 48000)
  const b = Y.momentaryMax(burst, 48000)
  assert.ok(
    Math.abs(b + 6.02) < 0.1,
    `a 0.2 s burst reads ${b.toFixed(2)} LUFS, a 400 ms window gives -6.02`,
  )
  assert.equal(
    Y.momentaryMax(new Float32Array(48000), 48000),
    -Infinity,
    'digital silence has no loudness',
  )
  console.log(
    'ym2612: K-weighting = BS.1770-4 tables at 48 kHz; 997 Hz full scale reads -3.01 LUFS at 48 kHz and the chip rate',
  )
}

// --- the editor's envelope view draws that curve on the same scales ---
{
  const { envelopePoints, releaseX, ENVELOPE_BOX } = await import(
    '../src/utils/envelopePoints.ts'
  )
  const pts = (o) =>
    envelopePoints({ ...OFF, ...o })
      .split(' ')
      .map((p) => p.split(',').map(Number))
  const { width, height } = ENVELOPE_BOX
  assert.ok(
    pts({ ar: 0, tl: 0 }).every(([, y]) => y === height),
    'ar 0 draws a flat line at the bottom',
  )
  const held = pts({ ar: 31, d1: 0, tl: 0, rr: 15 })
  const at = (x) => held.find(([px]) => px >= x)[1]
  assert.equal(at(width / 4), 0, 'd1 0 draws the peak held at the top')
  assert.ok(at(releaseX + 10) > height / 2, 'released at the marker')
  assert.equal(releaseX, (Y.ENV_VIEW.gateS / Y.ENV_VIEW.totalS) * width)
  assert.equal(at(width / 4 + 1), 0)
  assert.ok(
    Math.abs(
      pts({ ar: 31, tl: 16 })[50][1] - (12 / Y.ENV_VIEW.dbRange) * height,
    ) < 0.2,
    'tl 16 sits 12 dB down',
  )
  console.log(
    'ym2612: the editor draws the chip envelope in seconds and dB with a release marker',
  )
}

// the editor stores detune as files do (3 = centre); the chip register is sign-magnitude.
// Oracle: Furnace's dtTable, which the firmware's file_dt_to_chip also follows.
{
  const DT_TABLE = [7, 6, 5, 0, 1, 2, 3, 4]
  const op = { ...OFF, mul: 1 }
  const got = DT_TABLE.map((_, det) => {
    const w = Y.channelWrites({
      al: 7,
      fb: 0,
      lfo: 0,
      ams: 0,
      fms: 0,
      operators: [{ ...op, det }, op, op, op],
    })
    return w.find(([, reg]) => reg === 0x30)[2] >> 4
  })
  assert.deepEqual(
    got,
    DT_TABLE,
    'detune 0..7 reaches register DT1 as Furnace and the firmware send it',
  )
  console.log(
    'ok - detune: file values 0..7 reach the chip as dtTable maps them (3 and 7 = no detune)',
  )
}
