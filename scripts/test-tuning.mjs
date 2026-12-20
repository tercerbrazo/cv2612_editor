// Tuning check: the pitch estimator on synthetic signals, the firmware pitch model, every
// verdict pattern, and that the messages a run sends are all sent back.
import assert from 'node:assert/strict'
import { midiToHz } from '../src/audio/ym2612.js'
import {
  cents,
  deliveredRate,
  ESTIMATOR,
  estimatePitch,
} from '../src/diagnostics/pitch.ts'
import {
  BUDGET,
  CHANNEL_GAP_DB,
  CLOCK_TOLERANCE,
  classify,
  compareRuns,
  JITTER_CENTS,
  modelHz,
  NEUTRAL_SETTINGS,
  RATE_MISMATCH_CENTS,
  restoreMessages,
  SLOPE_CENTS_PER_OCTAVE,
  SNR_MIN_DB,
  setupMessages,
  soundVerdict,
  TEST_INSTRUMENT,
  TEST_NOTES,
  toResults,
  uniformPatch,
  WOBBLE_CENTS,
} from '../src/diagnostics/tuning.ts'
import {
  cleanStateRestoreMessages,
  sineMessages,
  sineRestoreMessages,
} from '../src/monitor/stimulusMessages.ts'
import { initialSettings } from '../src/utils/defaultSettings.ts'
import { MidiChannelEnum } from '../src/utils/fwEnums.gen.ts'
import { MidiCommands } from '../src/utils/midiCommands.gen.ts'
import { MOD_W_CC } from '../src/utils/morphScenes.gen.ts'
import {
  CENTS_PER_COUNT,
  CONCERT_MUL,
  packCv,
  TABLE_TRIM_CENTS,
} from '../src/utils/pitchModel.ts'
import { cleanStateCCs } from '../src/utils/settingsCC.ts'
import {
  buildStateMessages,
  settingMessage,
} from '../src/utils/syncMessages.ts'
import { state as vectorState } from './vector-states.mjs'

let checks = 0
const ok = (cond, msg) => {
  assert.ok(cond, msg)
  checks++
}

// deterministic noise: the same signal every run
const noise = (seed) => {
  let r = seed
  return () => {
    r = (r * 1103515245 + 12345) % 2147483648
    return (r / 2147483648) * 2 - 1
  }
}
const UNIFORM_RMS = 1 / Math.sqrt(3)
const AMP = 0.3

// harmonics: amplitudes of partials 1..n; snrDb: white noise that far below the signal
const tone = (
  hz,
  fs,
  { s = 0.45, harmonics = [1], snrDb = null, seed = 7 } = {},
) => {
  const n = Math.round(fs * s)
  const x = new Float32Array(n)
  const rnd = noise(seed)
  const sigRms = AMP * Math.sqrt(harmonics.reduce((a, h) => a + h * h, 0) / 2)
  const nAmp = snrDb === null ? 0 : sigRms / 10 ** (snrDb / 20) / UNIFORM_RMS
  for (let i = 0; i < n; i++) {
    let v = 0
    harmonics.forEach((a, k) => {
      v += a * Math.sin((2 * Math.PI * hz * (k + 1) * i) / fs + k)
    })
    x[i] = AMP * v + nAmp * rnd()
  }
  return x
}

// --- estimator -----------------------------------------------------------
let worstClean = 0
let worstDirty = 0
for (const fs of [44100, 48000, 96000])
  for (const note of TEST_NOTES)
    for (const off of [-12.5, 7.3, RATE_MISMATCH_CENTS]) {
      const hz = midiToHz(note) * 2 ** (off / 1200)
      const e = estimatePitch(tone(hz, fs), fs)
      ok(e.ok, `clean sine ${note} @${fs}: ${e.reason}`)
      worstClean = Math.max(worstClean, Math.abs(cents(e.hz, hz)))
      for (let seed = 1; seed <= (off === 7.3 ? 3 : 0); seed++) {
        const d = estimatePitch(
          tone(hz, fs, {
            harmonics: [1, 0.8, 0.5, 0.3],
            snrDb: SNR_MIN_DB,
            seed: seed * note,
          }),
          fs,
        )
        ok(d.ok, `harmonics+noise ${note} @${fs}: ${d.reason}`)
        worstDirty = Math.max(worstDirty, Math.abs(cents(d.hz, hz)))
      }
    }
ok(
  worstClean <= 0.01,
  `clean sines within 0.01 c, worst ${worstClean.toFixed(4)} c`,
)
ok(
  worstDirty <= BUDGET.estimatorCents,
  `harmonics + noise at ${SNR_MIN_DB} dB SNR within the ${BUDGET.estimatorCents} c budget, worst ${worstDirty.toFixed(3)} c`,
)
console.log(
  `estimator: clean sines worst ${worstClean.toFixed(4)} c, harmonics + ${SNR_MIN_DB} dB noise worst ${worstDirty.toFixed(3)} c (budget ${BUDGET.estimatorCents} c)`,
)

// a weak fundamental under a loud octave is still the fundamental, never the octave
for (const note of TEST_NOTES) {
  const hz = midiToHz(note)
  const e = estimatePitch(tone(hz, 48000, { harmonics: [0.3, 1, 0.4] }), 48000)
  ok(
    e.ok && Math.abs(cents(e.hz, hz)) < 0.1,
    `${note}: weak fundamental read as ${e.ok ? cents(e.hz, hz).toFixed(1) : e.reason} c`,
  )
}

// the estimator reads time in the rate it is given: a 44.1 kHz capture read as 48 kHz is sharp
{
  const hz = midiToHz(69)
  const x = tone(hz, 44100)
  const right = estimatePitch(x, 44100)
  const wrong = estimatePitch(x, 48000)
  ok(
    Math.abs(cents(right.hz, hz)) < 0.01,
    `44.1 kHz read at 44.1 kHz: ${cents(right.hz, hz)}`,
  )
  ok(
    Math.abs(cents(wrong.hz, hz) - RATE_MISMATCH_CENTS) < 0.01,
    `44.1 kHz read at 48 kHz: ${cents(wrong.hz, hz).toFixed(3)} c, want ${RATE_MISMATCH_CENTS.toFixed(3)}`,
  )
}

// no pitch: silence and noise say so instead of returning a number
{
  const silent = estimatePitch(new Float32Array(20000), 48000)
  ok(!silent.ok, 'silence gave a pitch')
  const rnd = noise(3)
  const hiss = estimatePitch(
    Float32Array.from({ length: 20000 }, () => rnd() * 0.3),
    48000,
  )
  ok(!hiss.ok, `white noise gave a pitch: ${hiss.hz}`)
  // a glide over two octaves: every frame periodic, few near the median
  const fs = 48000
  let ph = 0
  const glide = Float32Array.from({ length: fs }, (_, i) => {
    ph += (2 * Math.PI * 200 * 4 ** (i / fs)) / fs
    return 0.3 * Math.sin(ph)
  })
  const g = estimatePitch(glide, fs)
  ok(
    !g.ok && /frames stable/.test(g.reason),
    `a glide gave one pitch: ${g.reason ?? g.hz}`,
  )
}

// a pitch stepping by two V/OCT counts inside the note is not one stable pitch
{
  const fs = 48000
  const base = midiToHz(60)
  const x = new Float32Array(Math.round(fs * 0.45))
  let ph = 0
  for (let i = 0; i < x.length; i++) {
    const step = Math.floor(i / (fs * 0.06)) % 2 ? 2 * CENTS_PER_COUNT : 0
    ph += (2 * Math.PI * base * 2 ** (step / 1200)) / fs
    x[i] = AMP * Math.sin(ph)
  }
  const e = estimatePitch(x, fs)
  ok(
    !e.ok || e.spreadCents > WOBBLE_CENTS,
    `25 c steps read as stable: spread ${e.spreadCents}`,
  )
}

// frames per wall-clock second, with message timing jitter
{
  const rnd = noise(11)
  const pts = []
  for (let k = 0; k < 2000; k++) {
    const frames = (k + 1) * 128
    pts.push([(frames / 44100) * 1000 + rnd() * 3, frames])
  }
  const r = deliveredRate(pts)
  ok(Math.abs(r / 44100 - 1) < CLOCK_TOLERANCE / 10, `delivered rate ${r}`)
}

// a stalled main thread delivers late, never early: a 1 s backlog flushed at the end is no clock error
{
  for (const stallMs of [500, 1000]) {
    const pts = []
    for (let k = 0; k < (9 * 48000) / 128; k++) {
      const frames = (k + 1) * 128
      const t = (frames / 48000) * 1000
      pts.push([t > 9000 - stallMs ? 9000 : t, frames])
    }
    const r = deliveredRate(pts)
    ok(
      Math.abs(r / 48000 - 1) < CLOCK_TOLERANCE / 10,
      `${stallMs} ms stall read as a clock off by ${((r / 48000 - 1) * 100).toFixed(2)} %`,
    )
  }
  const drift = []
  for (let k = 0; k < 3000; k++) drift.push([k * 1.01, k * 48])
  ok(
    Math.abs(deliveredRate(drift) / (48000 / 1.01) - 1) < 1e-6,
    'a real rate difference still reads as one',
  )
}

// --- firmware model ------------------------------------------------------
// test_pitch.cpp freezes A4 at block 4, fnum 1042: the same packing here
assert.deepEqual(packCv(456), { fnum: 1042, block: 4 })
assert.deepEqual(packCv(192), { fnum: 1239, block: 1 })
checks += 2
{
  const a4 = cents(modelHz(69), 440)
  ok(Math.abs(a4 - 6.508) < 0.001, `A4 on a nominal unit: ${a4}`)
  ok(
    Math.abs(TABLE_TRIM_CENTS - 5.887) < 0.001,
    `table trim ${TABLE_TRIM_CENTS}`,
  )
}

// --- verdicts ------------------------------------------------------------
const CAPTURE = {
  sampleRate: 48000,
  deviceRate: 48000,
  deliveredRate: 48000,
  noiseDb: [-90, -90],
}
const CTX = { transpose: 64, tuning: 64 }
const reading = (note, c, over = {}) => ({
  note,
  hz: modelHz(note) * 2 ** (c / 1200),
  spreadCents: 0.05,
  snrDb: 50,
  levelsDb: [-20, -20],
  ...over,
})
const run = (f, capture = CAPTURE, ctx = CTX) =>
  classify(toResults(TEST_NOTES.map((n) => f(n))), capture, ctx)

{
  const v = run((n) => reading(n, 2))
  ok(v.kind === 'in-tune' && v.ok, `+2 c is in tune: ${v.kind}`)
  ok(v.title === 'In tune: every note within ±2 c of the firmware', v.title)
}
{
  // four counts of rest error
  const v = run((n) => reading(n, 4 * CENTS_PER_COUNT))
  ok(v.kind === 'offset' && !v.ok, `+50 c: ${v.kind}`)
  ok(
    v.title === 'The whole module is +50 c sharp (every note the same)',
    v.title,
  )
  ok(/stored pitch rest \(4 ADC/.test(v.cause), v.cause)
  const flat = run((n) => reading(n, -4 * CENTS_PER_COUNT))
  ok(/is −50 c flat/.test(flat.title), flat.title)
  ok(v.remedies.includes('recalibrate'), 'offset offers recalibration')
  ok(
    v.evidence.some((e) => /4 step/.test(e)),
    v.evidence.join('\n'),
  )
}
{
  const v = run((n) => reading(n, 2 * CENTS_PER_COUNT), CAPTURE, {
    ...CTX,
    tuning: 66,
  })
  ok(v.kind === 'in-tune', `+25 c with tuning +2 sent: ${v.kind}`)
  ok(
    v.evidence.some((e) => /fine tuning 2 steps/.test(e)),
    v.evidence.join('\n'),
  )
}
{
  // just past the resonator: a two-count rest error is one candidate, flagged as such
  const v = run((n) => reading(n, 25))
  ok(v.kind === 'offset', `+25 c, nothing sent: ${v.kind}`)
}
{
  const v = run((n) => reading(n, ((n - 60) / 12) * 3 * SLOPE_CENTS_PER_OCTAVE))
  ok(v.kind === 'scale', `slope ${3 * SLOPE_CENTS_PER_OCTAVE} c/oct: ${v.kind}`)
}
{
  const v = run((n) => reading(n, n === 69 ? 3 * JITTER_CENTS : 0))
  ok(v.kind === 'jitter', `one note ${3 * JITTER_CENTS} c out: ${v.kind}`)
}
{
  const v = run((n) => ({
    ...reading(n, 0),
    hz: null,
    snrDb: 2,
    reason: 'no periodic frame',
  }))
  ok(v.kind === 'no-signal', `nothing heard: ${v.kind}`)
}
{
  const v = run((n) => reading(n, 0, n === 84 ? { hz: null, snrDb: 5 } : {}))
  ok(v.kind === 'partial', `C6 missing: ${v.kind}`)
}
{
  const v = run((n) => reading(n, 0), { ...CAPTURE, deliveredRate: 44100 })
  ok(v.kind === 'clock', `44.1k frames on a 48k context: ${v.kind}`)
  const fine = run((n) => reading(n, 0), {
    ...CAPTURE,
    deliveredRate: 48000 * (1 + CLOCK_TOLERANCE / 2),
  })
  ok(fine.kind === 'in-tune', `clock within tolerance: ${fine.kind}`)
}
{
  const v = run((n) =>
    reading(n, 0, { levelsDb: [-20, -20 - CHANNEL_GAP_DB - 1] }),
  )
  ok(v.kind === 'channel', `input 2 silent: ${v.kind}`)
}
{
  const v = run((n) => reading(n, 0, { spreadCents: WOBBLE_CENTS * 2 }))
  ok(v.kind === 'unstable', `wobbling notes: ${v.kind}`)
}
{
  const v = run((n) => reading(n, -1200 + 20))
  ok(v.kind === 'offset' && /wrong clock/.test(v.title), v.title)
}
{
  const v = run((n) => reading(n, RATE_MISMATCH_CENTS))
  ok(
    v.evidence.some((e) => /44\.1 kHz/.test(e)),
    v.evidence.join('\n'),
  )
}

// --- before / after a remedy ----------------------------------------------
{
  const c = compareRuns(50, 0.2, 'recalibrate')
  ok(c.confirmed && /4 ADC count/.test(c.text), c.text)
  const same = compareRuns(50, 50.4, 'recalibrate')
  ok(!same.confirmed && /not the rest calibration/.test(same.text), same.text)
  const odd = compareRuns(50, 30, 'recalibrate')
  ok(!odd.confirmed && /whole number/.test(odd.text), odd.text)
  const tu = compareRuns(-37.5, 0, 'centre-tuning')
  ok(tu.confirmed && /-3 step/.test(tu.text), tu.text)
}

// --- the user's sound ------------------------------------------------------
{
  const mod = toResults(TEST_NOTES.map((n) => reading(n, 6)))
  const octaveDown = {
    ...TEST_INSTRUMENT,
    operators: TEST_INSTRUMENT.operators.map((o) => ({
      ...o,
      mul: CONCERT_MUL - 1,
    })),
  }
  const low = toResults(TEST_NOTES.map((n) => reading(n, 6 - 1200)))
  const v = soundVerdict(mod, low, octaveDown, 0)
  ok(
    v.ok && /MUL/.test(v.title),
    `MUL ${CONCERT_MUL - 1} (an octave below CONCERT_MUL ${CONCERT_MUL}) reads as MUL: ${v.title}`,
  )
  const det = {
    ...TEST_INSTRUMENT,
    operators: TEST_INSTRUMENT.operators.map((o, i) =>
      i === 0 ? { ...o, det: 5 } : o,
    ),
  }
  const sharp = toResults(TEST_NOTES.map((n) => reading(n, 6 + 4)))
  const d = soundVerdict(mod, sharp, det, 0)
  ok(
    !d.ok && d.evidence.some((e) => /S1 detune \+2/.test(e)),
    d.evidence.join('\n'),
  )
  const silent = toResults(TEST_NOTES.map((n) => reading(n, 0, { hz: null })))
  const none = soundVerdict(mod, silent, TEST_INSTRUMENT, 0)
  ok(!none.ok && /could not be measured/.test(none.title), none.title)
  const off = soundVerdict(mod, sharp, TEST_INSTRUMENT, 0)
  ok(
    !off.ok && /Nothing in the instrument data/.test(off.cause),
    `an offset no data explains is not blamed on the instrument: ${off.cause}`,
  )
  const vib = {
    ...TEST_INSTRUMENT,
    fms: 3,
  }
  const wobbly = soundVerdict(mod, sharp, vib, 5)
  ok(
    !wobbly.ok &&
      /instrument itself/.test(wobbly.cause) &&
      wobbly.evidence.some((e) => /LFO vibrato/.test(e)),
    `FMS with the LFO on is named as vibrato: ${wobbly.evidence.join(' | ')}`,
  )
  // detune 7 is -0 on the chip, heard like 3
  const seven = soundShift7()
  ok(seven, 'detune 7 named as detuned')
}
function soundShift7() {
  const inst = {
    ...TEST_INSTRUMENT,
    operators: TEST_INSTRUMENT.operators.map((o, i) =>
      i === 0 ? { ...o, det: 7 } : o,
    ),
  }
  const mod = toResults(TEST_NOTES.map((n) => reading(n, 0)))
  const v = soundVerdict(mod, mod, inst, 0)
  return v.ok && !v.evidence.some((e) => /detune/.test(e))
}

// --- what a run sends, it sends back -----------------------------------------
{
  const inst = { ...TEST_INSTRUMENT }
  const state = {
    pid: 'p',
    settings: {
      ...initialSettings,
      pm: 3,
      portamento: 40,
      qz: 2,
      rc: 16,
      tr: 64,
      tu: 64,
    },
    bindings: [[1, 2], [], [7]],
    patches: {
      p: {
        ...uniformPatch(
          {
            ...inst,
            al: 4,
            operators: inst.operators.map((o) => ({ ...o, tl: 30, det: 6 })),
          },
          5,
        ),
        routing: [1, 2, 3, 0, 1, 2],
      },
    },
  }
  const key = ([ch, cc, v]) => (ch === 15 ? `cmd ${cc} ${v}` : `${ch}:${cc}`)
  const sent = setupMessages(uniformPatch(TEST_INSTRUMENT))
  const back = restoreMessages(state)
  const backKeys = new Set(back.map(key))
  const missing = sent
    .filter(([ch]) => ch !== 15)
    .filter((m) => !backKeys.has(key(m)))
  ok(
    missing.length === 0,
    `sent and never restored: ${missing.map(key).join(', ')}`,
  )
  for (const id of Object.keys(NEUTRAL_SETTINGS)) {
    const want = settingMessage(id, state.settings[id])
    ok(
      back.some((m) => m.join() === want.join()),
      `setting ${id} not sent back as ${state.settings[id]}`,
    )
  }
  // the values that go back are the editor's, exactly as a full sync would send them
  const full = new Map(
    buildStateMessages({
      ...state,
      settings: { ...state.settings, sequence: [] },
    })
      .filter(([ch]) => ch !== 15)
      .map((m) => [key(m), m[2]]),
  )
  const wrong = back
    .filter(([ch]) => ch !== 15)
    .filter((m) => full.get(key(m)) !== m[2])
  ok(
    wrong.length === 0,
    `restored with a value the sync would not send: ${wrong.map(key).join(', ')}`,
  )
  const binds = back.filter(
    ([ch, cc]) => ch === 15 && cc !== MidiCommands.CLEAR_BINDINGS,
  )
  ok(binds.length === 3, `bindings restored: ${binds.length}`)
  ok(
    back.findIndex(([, cc]) => cc === MidiCommands.CLEAR_BINDINGS) <
      back.findIndex(([ch, cc]) => ch === 15 && cc === MidiCommands.BIND_X),
    'bindings cleared before they are re-sent',
  )
}

// --- the Monitor's held stimuli send back every CC they sent, at the editor's value --------
{
  const st = vectorState(true)
  const patch = st.patches[st.pid]
  const key = ([ch, cc]) => `${ch}:${cc}`
  const full = new Map(buildStateMessages(st).map((m) => [key(m), m[2]]))
  for (const [name, sent, back] of [
    ['sine patch', sineMessages(st.settings), sineRestoreMessages(patch)],
    ['clean state', cleanStateCCs(), cleanStateRestoreMessages(st.settings)],
  ]) {
    const backKeys = new Set(back.map(key))
    const notBack = sent
      .filter(([, cc]) => cc !== MOD_W_CC)
      .filter((m) => !backKeys.has(key(m)))
    ok(
      sent.length > 1 && notBack.length === 0,
      `${name}: sent and never sent back: ${notBack.map(key).join(', ')}`,
    )
    const wrong = back.filter((m) => full.get(key(m)) !== m[2])
    ok(
      wrong.length === 0,
      `${name}: sent back a value a sync would not send: ${wrong.map(key).join(', ')}`,
    )
  }
  ok(
    sineMessages({ ...st.settings, rc: MidiChannelEnum.CH5 }).some(
      ([ch, cc]) => cc === MOD_W_CC && ch === MidiChannelEnum.CH5,
    ),
    'sine patch: W on the channel the module listens on',
  )
}

ok(
  ESTIMATOR.minHz < midiToHz(36) && ESTIMATOR.maxHz > midiToHz(84) * 2,
  'test notes inside the search range',
)
console.log(`tuning: ${checks} checks passed`)
