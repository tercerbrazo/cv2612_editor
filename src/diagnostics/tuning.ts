// Tuning check: what to play, how to read it, and which cause the numbers point to. Pure.

import { deepClone } from 'valtio/utils'
import { midiToHz } from '../audio/ym2612.js'
import { MidiChannelEnum, PlayModeEnum, TRANSPOSE_CENTER } from '../enums.ts'
import { CARRIER_OPS, OP_TO_DIGIT } from '../utils/carriers.ts'
import { heardDetune } from '../utils/detune.ts'
import { ALL_NOTES_OFF_CC } from '../utils/fwProtocol.gen.ts'
import { CHANNEL_IDS, SCENE_IDS } from '../utils/moduleIds.ts'
import {
  CENTS_PER_COUNT,
  CONCERT_MUL,
  moduleHz,
  noteCv,
  PITCH_REST_DEADBAND,
  TABLE_TRIM_CENTS,
} from '../utils/pitchModel.ts'
import { PEDAL_CC } from '../utils/playModes.gen.ts'
import { TUNING_CENTER } from '../utils/settingsLimits.gen.ts'
import {
  bindingMessages,
  type CcMessage,
  clearBindingsMessage,
  patchMessages,
  type SoundPatch,
  settingMessage,
} from '../utils/syncMessages.ts'
import { cents } from './pitch.ts'
import type { Budget, Verdict } from './verdict.ts'

export const TEST_NOTES = [36, 48, 60, 69, 72, 84] as const
export const NOTE_NAMES: Record<number, string> = {
  36: 'C2',
  48: 'C3',
  60: 'C4',
  69: 'A4',
  72: 'C5',
  84: 'C6',
}
const OCTAVES_SPANNED = (84 - 36) / 12

export const TIMING = {
  // the test sound's attack is instant; this covers MIDI latency and the interface's buffer
  settleMs: 250,
  measureMs: 450,
  // RR 15 dies in a few ms; this keeps the next note's window clear of the last release
  gapMs: 120,
  silenceMs: 400,
} as const

const pctCents = (pct: number) => 1200 * Math.log2(1 + pct / 100)

// Every tolerance below comes from a part's datasheet, the firmware, or the synthetic tests.
export const BUDGET = {
  // scripts/test-tuning.mjs: worst synthetic case at the SNR floor is 0.023 c; 4× margin
  estimatorCents: 0.1,
  // Murata CSTNE16M0V530000R0 (Y1 in the BOM): ±0.5 % initial, ±0.3 % temperature, ±0.2 % aging
  resonatorInitialCents: pctCents(0.5),
  resonatorTempCents: pctCents(0.3),
  resonatorAgingCents: pctCents(0.2),
  resonatorWorstCents: pctCents(1.0),
  // the firmware's table trim: every note of a nominal unit plays this sharp
  tableTrimCents: TABLE_TRIM_CENTS,
  // one ADC count of V/OCT (= one table step)
  countCents: CENTS_PER_COUNT,
  // smallest offset a rest error can make: the deadband swallows ±1 count
  smallestRestCents: (PITCH_REST_DEADBAND + 1) * CENTS_PER_COUNT,
} as const

// Synthetic tests: at 30 dB the worst note is 0.023 c off; at 20 dB C2 can read 20 c off
export const SNR_MIN_DB = 30
// A table note holds its pitch to 0.01 c: more spread inside one note means something moves it
export const WOBBLE_CENTS = 3
// Note-to-note: the table fixes each note to 0.1 c, the estimator adds BUDGET.estimatorCents
export const JITTER_CENTS = 1
// A slope the jitter alone can't fake across the span: two notes at opposite ends ±JITTER
export const SLOPE_CENTS_PER_OCTAVE = (2 * JITTER_CENTS) / OCTAVES_SPANNED
// Interface vs computer clock: run timing noise ≈ 0.1 %; a 44.1/48 kHz mix-up is 8.8 %
export const CLOCK_TOLERANCE = 0.005
// one input this far below the other is a dead or unpatched output, not a level difference
export const CHANNEL_GAP_DB = 20

// 48 vs 44.1 kHz: a capture at the wrong rate reads every note off by this, sign by direction
export const RATE_MISMATCH_CENTS = 1200 * Math.log2(48000 / 44100)
// ATmega328PB datasheet Table 33-4: factory-calibrated 8 MHz RC, ±3.5 % (1.8-5.5 V, 0-70 °C)
const RC_TOLERANCE_CENTS = pctCents(3.5)
// YM clock is F_CPU / 2: the RC at 8 MHz halves it, the factory CKDIV8 makes 1 MHz
const CLOCK_FUSE_CENTS = [-1200, -4800] as const
// fine tuning by SHIFT + trimmer Y snaps to centre within this many steps (module_config.cpp)
const TRIMMER_TUNING_DETENT = 2

export const fmtC = (c: number, digits = 1) =>
  `${c >= 0 ? '+' : '−'}${Math.abs(c).toFixed(digits)} c`

// ---------------------------------------------------------------------------
// what is sent

// One sine: S1 alone at TL 0, CONCERT_MUL, detune centre, no LFO.
export const TEST_INSTRUMENT: Instrument = {
  al: 7,
  fb: 0,
  ams: 0,
  fms: 0,
  operators: [0, 127, 127, 127].map((tl) => ({
    ar: 31,
    d1: 0,
    sl: 0,
    d2: 0,
    rr: 15,
    tl,
    mul: CONCERT_MUL,
    det: 3,
    rs: 0,
    am: 0,
    ssg: 0,
  })) as Instrument['operators'],
}

// settings that would bend, glide, snap or re-voice a test note, and their neutral values
export const NEUTRAL_SETTINGS = {
  pm: PlayModeEnum.POLY,
  portamento: 0,
  qz: 0,
} as const satisfies Partial<Record<SettingParam, number>>
const NEUTRALISED = Object.keys(
  NEUTRAL_SETTINGS,
) as (keyof typeof NEUTRAL_SETTINGS)[]

// the same sound in every cell of every scene: no morph position can change it
export const uniformPatch = (inst: Instrument, lfo = 0): SoundPatch => ({
  routing: CHANNEL_IDS.map(() => 3) as SoundPatch['routing'],
  scenes: SCENE_IDS.map(() => ({
    lfo,
    channels: CHANNEL_IDS.map(() => ({
      ...deepClone(inst),
      origin: '',
    })),
  })) as SoundPatch['scenes'],
})

// What a run sends before its notes. Built from its own objects: the editor state is only read.
export const setupMessages = (sound: SoundPatch): CcMessage[] => [
  clearBindingsMessage(),
  ...NEUTRALISED.map((id) => settingMessage(id, NEUTRAL_SETTINGS[id])),
  ...patchMessages(sound),
]

// Everything setupMessages touched, back to what the editor holds for the module.
export const restoreMessages = (state: State): CcMessage[] => [
  ...patchMessages(state.patches[state.pid]),
  ...NEUTRALISED.map((id) => settingMessage(id, state.settings[id])),
  clearBindingsMessage(),
  ...bindingMessages(state.bindings),
]

// the channel the module listens on (omni: any)
export const noteChannel = (settings: State['settings']): number =>
  settings.rc === MidiChannelEnum.OMNI ? 0 : settings.rc

// before the notes: wheel centred, pedal up, nothing held
export const quietMessages = (ch: number): number[][] => [
  [0xe0 | ch, 0x00, 0x40],
  [0xb0 | ch, PEDAL_CC, 0],
  [0xb0 | ch, ALL_NOTES_OFF_CC, 0],
]

// ---------------------------------------------------------------------------
// what is measured

export type NoteReading = {
  note: number
  hz: number | null
  spreadCents: number
  snrDb: number
  // per input channel, dB full scale
  levelsDb: number[]
  reason?: string
}

export type CaptureInfo = {
  sampleRate: number
  // what the input device reports, when it does
  deviceRate: number | null
  // frames per second measured against the computer's clock
  deliveredRate: number
  noiseDb: number[]
}

export type NoteResult = NoteReading & {
  // the firmware's frequency for this note on a nominal module (fnum rounding and table trim in)
  modelHz: number
  centsVsTet: number | null
  // vs the firmware model: what the unit adds
  residual: number | null
}

export const tetHz = (note: number) => midiToHz(note)
export const modelHz = (note: number) => moduleHz(noteCv(note))

export const toResults = (readings: NoteReading[]): NoteResult[] =>
  readings.map((r) => ({
    ...r,
    modelHz: modelHz(r.note),
    centsVsTet: r.hz === null ? null : cents(r.hz, tetHz(r.note)),
    residual: r.hz === null ? null : cents(r.hz, modelHz(r.note)),
  }))

// least-squares line residual = a + b·octaves(from C4)
export function fitLine(results: readonly NoteResult[]) {
  const pts = results
    .filter((r) => r.residual !== null)
    .map((r) => [(r.note - 60) / 12, r.residual as number] as const)
  const n = pts.length
  const mx = pts.reduce((s, [x]) => s + x, 0) / n
  const my = pts.reduce((s, [, y]) => s + y, 0) / n
  let sxy = 0
  let sxx = 0
  for (const [x, y] of pts) {
    sxy += (x - mx) * (y - my)
    sxx += (x - mx) ** 2
  }
  const slope = sxx > 0 ? sxy / sxx : 0
  const offset = my - slope * mx
  const jitter = Math.max(
    ...pts.map(([x, y]) => Math.abs(y - (offset + slope * x))),
  )
  const mean = my
  return { offset, slope, jitter, mean, n }
}

// ---------------------------------------------------------------------------
// what it means

export type Remedy = 'recalibrate' | 'centre-tuning'

type Kind =
  | 'no-signal'
  | 'partial'
  | 'clock'
  | 'channel'
  | 'unstable'
  | 'jitter'
  | 'scale'
  | 'offset'
  | 'in-tune'
export type TuningVerdict = Verdict<Kind, Remedy>

export const errorBudget = (clockDev: number): Budget => [
  { label: 'estimator', cents: BUDGET.estimatorCents },
  { label: 'interface clock', cents: Math.abs(pctCents(clockDev * 100)) },
  { label: 'resonator tolerance', cents: BUDGET.resonatorInitialCents },
  { label: 'resonator over temperature', cents: BUDGET.resonatorTempCents },
  { label: 'resonator aging', cents: BUDGET.resonatorAgingCents },
]

type Context = {
  // the editor's copy of what it last sent; the module may hold another if changed on its panel
  transpose: number
  tuning: number
}

const settingsCents = (ctx: Context) =>
  (ctx.transpose - TRANSPOSE_CENTER) * 100 +
  (ctx.tuning - TUNING_CENTER) * CENTS_PER_COUNT

const near = (x: number, target: number, tol: number) =>
  Math.abs(x - target) <= tol

export function classify(
  results: readonly NoteResult[],
  capture: CaptureInfo,
  ctx: Context,
): TuningVerdict {
  const clockDev = capture.deliveredRate / capture.sampleRate - 1
  const v = (
    kind: Kind,
    title: string,
    cause: string,
    evidence: string[],
    todo: string[] = [],
    remedies: Remedy[] = [],
  ): TuningVerdict => ({
    kind,
    ok: kind === 'in-tune',
    title,
    cause,
    evidence,
    todo,
    remedies,
  })

  if (!Number.isFinite(clockDev) || Math.abs(clockDev) > CLOCK_TOLERANCE)
    return v(
      'clock',
      'The audio input runs at a different rate than the browser thinks',
      'Most likely the interface and the computer are set to different sample rates.',
      [
        `The browser reads ${capture.sampleRate} samples/s but receives ${Math.round(capture.deliveredRate)} per second of the computer's clock (${(clockDev * 100).toFixed(2)} %, tolerance ${CLOCK_TOLERANCE * 100} %).`,
        `Every pitch would read ${fmtC(-pctCents(clockDev * 100))} off for this reason alone, so no tuning verdict is given.`,
      ],
      [
        "Set the interface and the computer's audio settings to the same sample rate (48 kHz), then run the check again.",
      ],
    )

  const heard = results.filter((r) => r.hz !== null && r.snrDb >= SNR_MIN_DB)
  const snrs = results.map(
    (r) => `${NOTE_NAMES[r.note]} ${r.snrDb.toFixed(0)} dB`,
  )
  if (heard.length === 0)
    return v(
      'no-signal',
      'No test note reached the input',
      "Most likely the module isn't getting MIDI, or OUT 1 isn't reaching this input.",
      [
        `Signal above the noise floor per note: ${snrs.join(', ')} (needed: ${SNR_MIN_DB} dB).`,
        `Input noise floor: ${capture.noiseDb.map((d) => `${d.toFixed(0)} dBFS`).join(' / ')}.`,
      ],
      [
        "Watch the module's LED while the check plays: if it does not blink on each note, the module is not receiving MIDI (wrong MIDI output or receive channel, or the clock fuse is wrong: then reflash it from Firmware on this page).",
        'If it blinks: OUT 1 is not reaching the chosen input (cable, input gain, or another input picked).',
      ],
    )
  if (heard.length < results.length)
    return v(
      'partial',
      'Some test notes did not come through cleanly',
      'Most likely the input gain: too low for some notes, or clipping.',
      [
        `Signal above the noise floor per note: ${snrs.join(', ')} (needed: ${SNR_MIN_DB} dB).`,
        ...results
          .filter((r) => r.reason)
          .map((r) => `${NOTE_NAMES[r.note]}: ${r.reason}.`),
      ],
      [
        'Raise the input gain until the loudest note stays below clipping and run again; with a measurement for every note the check can tell a pattern from a single bad reading.',
      ],
    )

  const chans = results[0]?.levelsDb.length ?? 1
  if (chans >= 2) {
    const gaps = heard.map((r) => r.levelsDb[0] - r.levelsDb[1])
    const gap = gaps.reduce((a, b) => a + b, 0) / gaps.length
    if (Math.abs(gap) >= CHANNEL_GAP_DB)
      return v(
        'channel',
        `Input ${gap > 0 ? 2 : 1} gets ${Math.abs(gap).toFixed(0)} dB less than input ${gap > 0 ? 1 : 2}`,
        'A module output or the cable to that input: from here they look the same.',
        [
          `The test sound goes to both outputs at the same level; one input reads ${Math.abs(gap).toFixed(1)} dB lower on average (threshold ${CHANNEL_GAP_DB} dB).`,
          'From here a dead output and an unpatched cable look the same.',
        ],
        [
          'Swap the two cables at the interface: if the quiet side moves with the cable, the module output is the cause; if it stays, it is that input.',
        ],
      )
  }

  const wobbly = heard.filter((r) => r.spreadCents > WOBBLE_CENTS)
  if (wobbly.length)
    return v(
      'unstable',
      'The pitch moves while a note is held',
      'Most likely something patched into V/OCT, or a pitch rest stored at the edge of its deadband.',
      [
        `Spread inside a note: ${wobbly.map((r) => `${NOTE_NAMES[r.note]} ±${r.spreadCents.toFixed(1)} c`).join(', ')} (a held test note stays within ±${WOBBLE_CENTS} c).`,
        `The test sound has no LFO, so the movement comes from the pitch input: one V/OCT count is ${CENTS_PER_COUNT} c.`,
      ],
      [
        'Unplug V/OCT and run again. If it still moves, recalibrate rests (no cables, trimmers centred): a rest stored at the edge of the ±1-count deadband lets ADC noise through as 25 c steps.',
      ],
      ['recalibrate'],
    )

  const fit = fitLine(heard)
  const per = heard
    .map((r) => `${NOTE_NAMES[r.note]} ${fmtC(r.centsVsTet as number)}`)
    .join(', ')
  if (Math.abs(fit.slope) > SLOPE_CENTS_PER_OCTAVE)
    return v(
      'scale',
      `The error grows by ${fmtC(fit.slope)} per octave`,
      "Most likely the measurement: MIDI notes can't make a slope on the module.",
      [
        `Per note vs A4 = 440 Hz: ${per}.`,
        `Slope ${fmtC(fit.slope, 2)}/octave (threshold ${SLOPE_CENTS_PER_OCTAVE.toFixed(2)} c/octave).`,
        'MIDI notes come from one table: rests, tuning, transpose and the resonator all shift every note by the same cents, so none of them makes a slope.',
      ],
      [
        'Suspect the measurement: run again with another input or interface. A V/OCT scale error is a different test (it needs a CV source).',
      ],
    )
  if (fit.jitter > JITTER_CENTS)
    return v(
      'jitter',
      'Notes disagree with each other by more than the table allows',
      'Most likely one bad reading.',
      [
        `Per note vs A4 = 440 Hz: ${per}.`,
        `Largest note off the common line: ${fit.jitter.toFixed(1)} c (allowed ${JITTER_CENTS} c: the table puts each note within 0.1 c, the estimator adds ${BUDGET.estimatorCents} c).`,
      ],
      [
        'Run again; if the same note stands out twice, note which and report it with these numbers.',
      ],
    )

  const settingsC = settingsCents(ctx)
  const r = fit.mean - settingsC
  const budget =
    BUDGET.resonatorWorstCents +
    BUDGET.estimatorCents +
    Math.abs(pctCents(clockDev * 100))
  const common = [
    `Per note vs A4 = 440 Hz: ${per} — the same offset at every note (spread ${fit.jitter.toFixed(1)} c).`,
    `Against the firmware's own frequencies for a nominal unit (which already sit ${fmtC(BUDGET.tableTrimCents)} above 440 Hz): ${fmtC(fit.mean)}.`,
  ]
  const settingsLine =
    settingsC === 0
      ? 'The editor last sent transpose 0 and fine tuning 0. A change made on the module (SHIFT + trimmer) is not visible here.'
      : `The editor last sent transpose ${ctx.transpose - TRANSPOSE_CENTER} and fine tuning ${ctx.tuning - TUNING_CENTER} steps: ${fmtC(settingsC)} of this offset.`
  if (Math.abs(r) <= budget) {
    const ambiguous = Math.abs(r) >= BUDGET.smallestRestCents - budget
    const worst = Math.max(
      ...heard.map((n) => Math.abs((n.residual as number) - settingsC)),
    )
    return v(
      'in-tune',
      `In tune: every note within ±${Math.max(1, Math.ceil(Math.round(worst * 10) / 10))} c of the firmware`,
      '',
      [
        Math.abs(r) <= BUDGET.resonatorInitialCents
          ? `Within the resonator's factory tolerance (${fmtC(r)}).`
          : `Off by ${fmtC(r)}, inside what the resonator allows with temperature and age.`,
        ...common,
        settingsLine,
        `Unexplained by settings: ${fmtC(r)}; the resonator allows up to ±${BUDGET.resonatorWorstCents.toFixed(1)} c (±${BUDGET.resonatorInitialCents.toFixed(1)} c from the factory, the rest with temperature and age).`,
        ...(ambiguous
          ? [
              `A rest stored ${PITCH_REST_DEADBAND + 1} counts off (${fmtC(BUDGET.smallestRestCents, 0)}) with a slow resonator can also land here: this check can't tell them apart without recalibrating.`,
            ]
          : []),
      ],
      ambiguous
        ? [
            'Recalibrate rests and measure again: the offset changes only if the rest was off.',
          ]
        : [
            `Nothing in the module to fix. To trim it by ear, fine tuning moves in ${CENTS_PER_COUNT} c steps.`,
          ],
      ambiguous ? ['recalibrate'] : [],
    )
  }

  const evidence = [...common, settingsLine]
  const todo: string[] = []
  const remedies: Remedy[] = []
  const fuse = CLOCK_FUSE_CENTS.find((c) =>
    near(fit.mean, c, RC_TOLERANCE_CENTS),
  )
  if (fuse !== undefined) {
    evidence.push(
      `${fmtC(fit.mean, 0)} is ${fuse / -1200} octave(s) down within the internal RC oscillator's ±3.5 %: the module runs on its RC instead of the resonator.`,
    )
    todo.push(
      'The clock fuse is wrong: reflash the firmware from Firmware on this page (the flasher sets the fuse).',
    )
    return v(
      'offset',
      'The module runs on the wrong clock',
      'Most likely the clock fuse: the module runs on its internal RC oscillator.',
      evidence,
      todo,
    )
  }
  const rate = [RATE_MISMATCH_CENTS, -RATE_MISMATCH_CENTS].find((c) =>
    near(fit.mean, c, BUDGET.resonatorWorstCents),
  )
  if (rate !== undefined)
    evidence.push(
      `${fmtC(fit.mean)} is close to ${fmtC(rate)}, the 48 vs 44.1 kHz ratio: an interface running at the other rate reads exactly this. The clock check above passed, so it is less likely, but set both to 48 kHz to rule it out.`,
    )
  const steps = Math.round(r / CENTS_PER_COUNT)
  const semis = r / 100
  if (
    Math.abs(semis - Math.round(semis)) * 100 <= budget &&
    Math.round(semis) !== 0
  )
    evidence.push(
      `${fmtC(r)} is ${Math.round(semis)} semitone(s): transpose set on the module (SHIFT + trimmer X), or rests ${Math.round(semis) * 8} counts off. Recalibrating tells which.`,
    )
  evidence.push(
    `Beyond the resonator (±${BUDGET.resonatorWorstCents.toFixed(1)} c): ${fmtC(r)} ≈ ${steps} step(s) of ${CENTS_PER_COUNT} c. Two things move pitch in those steps: the rests stored by calibration (a rest ${Math.abs(steps)} ADC counts off) and fine tuning${Math.abs(steps) > TRIMMER_TUNING_DETENT ? ' (SHIFT + trimmer Y)' : ` — not set by the trimmer, which snaps to centre within ${TRIMMER_TUNING_DETENT} steps`}.`,
  )
  if (ctx.tuning !== TUNING_CENTER) {
    todo.push('Centre fine tuning and measure again.')
    remedies.push('centre-tuning')
  }
  todo.push(
    'Recalibrate rests and measure again: if the offset drops by a whole number of steps, the rest was off.',
  )
  remedies.push('recalibrate')
  if (Math.abs(steps) > TRIMMER_TUNING_DETENT && ctx.tuning === TUNING_CENTER) {
    todo.push(
      "If it doesn't change, centre fine tuning and measure again (a setting changed on the module).",
    )
    remedies.push('centre-tuning')
  }
  const cause =
    ctx.tuning !== TUNING_CENTER
      ? `Most likely fine tuning (${ctx.tuning - TUNING_CENTER} step(s) of ${CENTS_PER_COUNT} c sent), else the stored pitch rest.`
      : `Most likely the stored pitch rest (${Math.abs(steps)} ADC count(s) of ${CENTS_PER_COUNT} c), else fine tuning set on the module.`
  return v(
    'offset',
    `The whole module is ${fmtC(r, 0)} ${r > 0 ? 'sharp' : 'flat'} (every note the same)`,
    cause,
    evidence,
    todo,
    remedies,
  )
}

// After a remedy: the offset before and after, and what the change proves.
export function compareRuns(
  before: number,
  after: number,
  remedy: Remedy,
): { confirmed: boolean; text: string } {
  const delta = after - before
  const steps = Math.round(-delta / CENTS_PER_COUNT)
  const whole = Math.abs(-delta - steps * CENTS_PER_COUNT) <= JITTER_CENTS
  const head = `Before ${fmtC(before)} → after ${fmtC(after)} (${fmtC(delta)}).`
  if (Math.abs(delta) <= JITTER_CENTS)
    return {
      confirmed: false,
      text: `${head} Unchanged within ${JITTER_CENTS} c: not the ${remedy === 'recalibrate' ? 'rest calibration' : 'fine tuning'}.`,
    }
  if (whole && steps !== 0)
    return {
      confirmed: true,
      text:
        remedy === 'recalibrate'
          ? `${head} Confirmed: the stored pitch rest was off by ${Math.abs(steps)} ADC count(s) (${CENTS_PER_COUNT} c each).`
          : `${head} Confirmed: fine tuning on the module was ${steps > 0 ? '+' : ''}${steps} step(s).`,
    }
  return {
    confirmed: false,
    text: `${head} The change isn't a whole number of ${CENTS_PER_COUNT} c steps, so something else moved between the runs (temperature, the input, settings).`,
  }
}

// ---------------------------------------------------------------------------
// the user's own sound

const halves = (mul: number) => (mul === 0 ? 1 : 2 * mul)
const gcd = (a: number, b: number): number => (b ? gcd(b, a % b) : a)
const SILENT_TL = 127

// what the instrument's own data shifts against the test tone, and the operators responsible
function soundShift(inst: Instrument, lfo: number) {
  const carriers = CARRIER_OPS[inst.al] ?? []
  const sounding = inst.operators
    .map((op, i) => ({ op, i }))
    .filter(({ op }) => op.tl < SILENT_TL)
  const g = sounding.reduce((acc, { op }) => gcd(acc, halves(op.mul)), 0)
  const mulCents = g ? 1200 * Math.log2(g / halves(CONCERT_MUL)) : 0
  const named = (i: number) => `S${OP_TO_DIGIT[i]}`
  const detuned = carriers
    .filter((i) => inst.operators[i].tl < SILENT_TL)
    .map((i) => ({ i, dt: heardDetune(inst.operators[i].det) - 3 }))
    .filter(({ dt }) => dt !== 0)
    .map(({ i, dt }) => `${named(i)} detune ${dt > 0 ? '+' : ''}${dt}`)
  const muls = sounding
    .filter(({ op }) => op.mul !== CONCERT_MUL)
    .map(({ op, i }) => `${named(i)} MUL ${op.mul}`)
  return {
    mulCents,
    detuned,
    muls,
    vibrato: lfo > 0 && inst.fms > 0,
  }
}

export function soundVerdict(
  module: readonly NoteResult[],
  sound: readonly NoteResult[],
  inst: Instrument,
  lfo: number,
): TuningVerdict {
  const s = soundShift(inst, lfo)
  const pairs = module
    .map((m, k) => [m, sound[k]] as const)
    .filter(([m, x]) => m.hz !== null && x?.hz != null)
  const v = (
    ok: boolean,
    title: string,
    cause: string,
    evidence: string[],
    todo: string[] = [],
  ): TuningVerdict => ({
    kind: ok ? 'in-tune' : 'offset',
    ok,
    title,
    cause,
    evidence,
    todo,
    remedies: [],
  })
  if (pairs.length === 0)
    return v(
      false,
      'Your sound could not be measured',
      'Most likely a sound with no clear fundamental.',
      [
        'No note of your sound gave a stable pitch: a sound without a clear fundamental (noise, bells, fast LFO) has no single pitch to compare.',
      ],
    )
  const diffs = pairs.map(([m, x]) => cents(x.hz as number, m.hz as number))
  const mean = diffs.reduce((a, b) => a + b, 0) / diffs.length
  const rest = mean - s.mulCents
  const per = pairs
    .map(([m], k) => `${NOTE_NAMES[m.note]} ${fmtC(diffs[k])}`)
    .join(', ')
  const evidence = [`Your sound vs the test tone, per note: ${per}.`]
  if (s.mulCents !== 0)
    evidence.push(
      `MUL accounts for ${fmtC(s.mulCents, 0)} (${s.muls.join(', ')}: the pitch heard is the greatest common divisor of the operators' frequencies; MUL ${CONCERT_MUL} plays the note).`,
    )
  if (s.detuned.length)
    evidence.push(
      `Detuned carriers: ${s.detuned.join(', ')}. Detune adds a fixed few hertz per key, so it shows more in cents on low notes. The module plays detune as the editor shows it (value − 3; 7 sounds as 3).`,
    )
  if (s.vibrato)
    evidence.push(
      'This sound has LFO vibrato (FMS with the LFO on): its pitch moves by design.',
    )
  const spread = Math.max(...diffs) - Math.min(...diffs)
  if (Math.abs(rest) <= JITTER_CENTS && spread <= 2 * JITTER_CENTS)
    return v(
      true,
      s.mulCents === 0
        ? 'Your sound plays exactly where the module does'
        : `Your sound plays ${fmtC(s.mulCents, 0)} from the test tone, all of it from MUL`,
      '',
      evidence,
    )
  evidence.push(
    `Left after MUL: ${fmtC(rest)} on average, ${spread.toFixed(1)} c between notes.`,
  )
  return v(
    false,
    `Your sound is ${fmtC(rest)} off the module's own pitch`,
    s.detuned.length || s.vibrato
      ? 'Most likely the instrument itself: detune or vibrato in its data.'
      : 'Nothing in the instrument data explains it.',
    evidence,
    s.detuned.length || s.vibrato
      ? [
          'That is the instrument, not the module: set the carriers named above to detune 3 (centre) if it should play in tune.',
        ]
      : [
          'No detune or vibrato in the data explains it: compare the two runs again; if it repeats, report the numbers.',
        ],
  )
}
