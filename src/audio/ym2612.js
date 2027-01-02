// The YM2612 as the editor and the tutorial drive it: registers, envelope generator, opn2.wasm stream, resampler, loudness.
// The tutorial loads a generated copy: edit this file, then run scripts/gen-manual-engine.mjs.

/** @typedef {{ ar: number, d1: number, sl: number, d2: number, rr: number, tl: number, rs: number, mul?: number, det?: number, am?: number }} EgOperator */
/** @typedef {{ al: number, fb: number, ams: number, fms: number, operators: readonly Required<EgOperator>[] }} ChipInstrument */
/** @typedef {[port: number, reg: number, val: number]} Write */

// the module's crystal; Yamaha's rate tables are given for the same 8 MHz
export const YM_CLOCK_HZ = 8_000_000
export const YM_SAMPLE_RATE = YM_CLOCK_HZ / 144
// the envelope generator advances once every 3 output samples
export const EG_TICKS_PER_S = YM_SAMPLE_RATE / 3
// one EG / TL step of the 10-bit attenuation: 96 dB over 1024 steps
export const ATT_DB = 0.09375
// shim output per unit of full scale: one full-level operator peaks near 0.8
export const FULL_SCALE = 1024
// how envelopes are drawn, in the editor and in the tutorial: key held GATE_S, seconds across, dB down
export const ENV_VIEW = { gateS: 1.2, totalS: 3, dbRange: 60 }

export const midiToHz = (/** @type {number} */ note) =>
  440 * 2 ** ((note - 69) / 12)

/**
 * f = fnum * 2^(block-1) * clock / (144 * 2^20): the highest block that keeps fnum in 11 bits
 * @param {number} hz
 */
export function ymPitch(hz) {
  for (let block = 0; block < 8; block++) {
    const fnum = Math.round(
      (hz * 144 * 2 ** 20) / (YM_CLOCK_HZ * 2 ** (block - 1)),
    )
    if (fnum < 2048) return { fnum, block }
  }
  return { fnum: 2047, block: 7 }
}

/** The frequency the chip plays for fnum/block. */
export const chipHz = (
  /** @type {number} */ fnum,
  /** @type {number} */ block,
) => (fnum * 2 ** (block - 1) * YM_SAMPLE_RATE) / 2 ** 20

const FN_NOTE = [0, 0, 0, 0, 0, 0, 0, 1, 2, 3, 3, 3, 3, 3, 3, 3]
/** Key code, as ym3438.c derives it for rate scaling and detune. */
export const kcodeOf = (
  /** @type {number} */ fnum,
  /** @type {number} */ block,
) => (block << 2) | FN_NOTE[(fnum >> 7) & 15]

// editor operator index -> chip slot: op0=S1, op1=S3, op2=S2, op3=S4 (registers +0/+4/+8/+C)
export const SLOT_OF_OP = [1, 3, 2, 4]
// the 8 algorithms as modulation edges [from slot, to slot], YM2608 manual p.22-23
export const ALGO_EDGES = [
  [
    [1, 2],
    [2, 3],
    [3, 4],
  ],
  [
    [1, 3],
    [2, 3],
    [3, 4],
  ],
  [
    [2, 3],
    [1, 4],
    [3, 4],
  ],
  [
    [1, 2],
    [2, 4],
    [3, 4],
  ],
  [
    [1, 2],
    [3, 4],
  ],
  [
    [1, 2],
    [1, 3],
    [1, 4],
  ],
  [[1, 2]],
  [],
]
/** Slots that reach the output: those that modulate nobody. */
export const carrierSlots = (/** @type {number} */ al) =>
  [1, 2, 3, 4].filter((k) => !ALGO_EDGES[al].some((e) => e[0] === k))

// channel 0..5: port 0 holds 0..2, port 1 holds 3..5
const portOf = (/** @type {number} */ ch) => (ch < 3 ? 0 : 1)
const offsetOf = (/** @type {number} */ ch) => ch % 3

/**
 * One channel's instrument registers, in the editor's operator order (op0=S1, op1=S3, op2=S2, op3=S4 = +0/4/8/C).
 * @param {ChipInstrument} inst
 * @returns {Write[]}
 */
/** File detune 0..7 (3 = centre, 7 = -0) to the sign-magnitude DT1 register, as Furnace's dtTable. */
export const fileDtToChip = (/** @type {number} */ det) =>
  det >= 3 ? det - 3 : 7 - det

export function channelWrites(inst, ch = 0) {
  const p = portOf(ch),
    o = offsetOf(ch)
  /** @type {Write[]} */
  const w = []
  inst.operators.forEach((op, i) => {
    const base = 0x30 + 4 * i + o
    w.push(
      [p, base, (fileDtToChip(op.det) << 4) | op.mul],
      [p, base + 0x10, op.tl],
      [p, base + 0x20, (op.rs << 6) | op.ar],
      [p, base + 0x30, (op.am << 7) | op.d1],
      [p, base + 0x40, op.d2],
      [p, base + 0x50, (op.sl << 4) | op.rr],
    )
  })
  w.push(
    [p, 0xb0 + o, (inst.fb << 3) | inst.al],
    [p, 0xb4 + o, 0xc0 | (inst.ams << 4) | inst.fms],
  )
  return w
}

/**
 * Block/fnum of a channel; the high byte must go first, the chip latches it on the low write.
 * @returns {Write[]}
 */
export function pitchWrites(ch, fnum, block) {
  const p = portOf(ch),
    o = offsetOf(ch)
  return [
    [p, 0xa4 + o, (block << 3) | (fnum >> 8)],
    [p, 0xa0 + o, fnum & 0xff],
  ]
}

/**
 * The LFO every channel shares; 0 is off, 1..7 its rate, as a scene stores it.
 * @returns {Write}
 */
export const lfoWrite = (/** @type {number} */ lfo) => [
  0,
  0x22,
  lfo === 0 ? 0 : 8 | lfo,
]

/** @returns {Write} key on (all four operators) or off for channel 0..5 */
export const keyWrite = (
  /** @type {number} */ ch,
  /** @type {boolean} */ on,
) => [0, 0x28, (on ? 0xf0 : 0) | (ch < 3 ? ch : ch + 1)]

// --- envelope generator, ported from Nuked OPN2 (ym3438.c, LGPL-2.1, Nuke.YKT) ---

const EG_STEPHI = [
  [0, 0, 0, 0],
  [1, 0, 0, 0],
  [1, 0, 1, 0],
  [1, 1, 1, 0],
]

/**
 * One operator's EG state; `kcode` is the key code of the note (kcodeOf), which rate scaling reads.
 * @param {EgOperator} op
 * @param {number} kcode
 */
export function egNew(op, kcode) {
  return {
    op,
    ksv: kcode >> (op.rs ^ 3),
    sl: op.sl | ((op.sl + 1) & 0x10),
    level: 0x3ff,
    state: 3,
    kon: false,
    prevKon: false,
  }
}

/**
 * One EG tick for every operator; g.timer is the chip's 12-bit EG counter.
 * @param {{ timer: number }} g
 * @param {ReturnType<typeof egNew>[]} egs
 */
export function egTick(g, egs) {
  const shiftLock = g.timer ? 1 + Math.log2(g.timer & -g.timer) : 0
  const low = g.timer & 3
  g.timer = (g.timer + 1) & 0xfff || 1
  for (const e of egs) {
    const o = e.op,
      konEvent = e.kon && !e.prevKon
    if (konEvent) e.state = 0
    const R =
      e.state === 0
        ? o.ar
        : e.state === 1
          ? o.d1
          : e.state === 2
            ? o.d2
            : o.rr * 2 + 1
    const rate = Math.min(63, 2 * R + e.ksv)
    let inc = 0
    if (R) {
      const sum = ((rate >> 2) + shiftLock) & 15
      if (rate < 48)
        inc =
          sum === 12
            ? 1
            : sum === 13
              ? (rate >> 1) & 1
              : sum === 14
                ? rate & 1
                : 0
      else inc = Math.min(4, EG_STEPHI[rate & 3][low] + (rate >> 2) - 11)
    }
    const ratemax = rate >> 1 === 31
    let level = e.level,
      add = 0
    const off = (level & 0x3f0) === 0x3f0
    if (konEvent && e.state === 0 && R && ratemax) level = 0
    else if (e.state === 0) {
      if (level === 0) e.state = 1
      else if (inc && !ratemax && e.kon) add = (~level << inc) >> 5
    } else if (e.state === 1) {
      if (level >> 4 === e.sl << 1) e.state = 2
      else if (!off && inc) add = 1 << (inc - 1)
    } else if (!off && inc) add = 1 << (inc - 1)
    if (!e.kon) e.state = 3
    if (!konEvent && e.state !== 0 && off) {
      e.state = 3
      level = 0x3ff
      add = 0
    }
    e.level = (level + add) & 0x3ff
    e.prevKon = e.kon
  }
}

/** Attenuation of an operator, envelope plus TL, in chip steps (0..1023, ATT_DB each). */
export const egAttenuation = (/** @type {ReturnType<typeof egNew>} */ e) =>
  Math.min(1023, e.level + (e.op.tl << 3))

/**
 * Attenuation in dB of one operator over a note: key on at 0, off at gateS, sampled perS times a second.
 * @param {EgOperator} op
 * @param {{ kcode: number, gateS?: number, totalS?: number, perS?: number, timer?: number }} o
 */
export function envelopeCurve(op, o) {
  const { kcode, gateS = ENV_VIEW.gateS, totalS = ENV_VIEW.totalS } = o
  const perS = o.perS ?? 200
  const g = { timer: o.timer ?? 0 },
    e = egNew(op, kcode),
    egs = [e]
  const n = Math.floor(totalS * perS) + 1,
    db = new Float32Array(n)
  const gate = gateS * EG_TICKS_PER_S
  e.kon = true
  let tick = 0
  for (let i = 0; i < n; i++) {
    const until = (i / perS) * EG_TICKS_PER_S
    for (; tick < until; tick++) {
      if (tick >= gate) e.kon = false
      egTick(g, egs)
    }
    db[i] = egAttenuation(e) * ATT_DB
  }
  return { perS, db }
}

// --- the emulator: opn2.wasm exports, driven through its write queue ---

/** @typedef {{ memory: WebAssembly.Memory, opn2_reset(): void, opn2_queue(p: number, r: number, v: number): number, opn2_queued(): number, opn2_stream(n: number): void, opn2_buffer(): number, opn2_buffer_frames(): number, opn2_eg_timer(): number }} Opn2Stream */

/** @param {Opn2Stream} x */
export function makeChip(x) {
  const chunk = x.opn2_buffer_frames()
  return {
    reset: () => x.opn2_reset(),
    /** @param {readonly Write[]} writes */
    write(writes) {
      for (const [p, r, v] of writes)
        if (!x.opn2_queue(p, r, v))
          throw new Error('opn2: write queue full, writes would be lost')
    },
    pending: () => x.opn2_queued(),
    egTimer: () => x.opn2_eg_timer(),
    /** n samples at YM_SAMPLE_RATE into out (from offset at), in full-scale units */
    render(/** @type {Float32Array} */ out, at = 0, n = out.length - at) {
      while (n > 0) {
        const k = Math.min(chunk, n)
        x.opn2_stream(k)
        const src = new Int16Array(x.memory.buffer, x.opn2_buffer(), k)
        for (let i = 0; i < k; i++) out[at + i] = src[i] / FULL_SCALE
        at += k
        n -= k
      }
      return out
    },
  }
}

/**
 * A sound as register writes: `writes` from reset, then each [seconds, writes] of `at` when its time comes.
 * Rendered from reset for `seconds`, in full-scale units at YM_SAMPLE_RATE.
 * @param {ReturnType<typeof makeChip>} chip
 * @param {{ writes: readonly Write[], at?: readonly [number, readonly Write[]][] }} sound
 */
export function renderSound(chip, sound, seconds) {
  const out = new Float32Array(Math.round(seconds * YM_SAMPLE_RATE))
  chip.reset()
  chip.write(sound.writes)
  let done = 0
  const events = [...(sound.at ?? [])].sort((a, b) => a[0] - b[0])
  for (const [s, w] of events) {
    const at = Math.min(out.length, Math.round(s * YM_SAMPLE_RATE))
    if (at > done) chip.render(out, done, at - done)
    done = Math.max(done, at)
    chip.write(w)
  }
  if (out.length > done) chip.render(out, done, out.length - done)
  return out
}

// --- band-limited resampling (J. O. Smith, "Digital Audio Resampling", CCRMA): windowed sinc, table-interpolated ---

/** Streams inRate to outRate; `pull(n)` must return the next n input samples. */
export function makeResampler(inRate, outRate, zeros = 32, perUnit = 512) {
  const step = inRate / outRate
  // cutoff below both Nyquists (fraction of the input's), leaving room for the window's transition band
  const fc = Math.min(1, outRate / inRate) * 0.9
  const half = Math.ceil(zeros / fc)
  const table = new Float32Array(half * perUnit + 2)
  for (let i = 0; i < table.length; i++) {
    const t = i / perUnit,
      x = Math.PI * fc * t
    const w =
      t >= half
        ? 0
        : 0.42 +
          0.5 * Math.cos((Math.PI * t) / half) +
          0.08 * Math.cos((2 * Math.PI * t) / half)
    table[i] = fc * (t === 0 ? 1 : Math.sin(x) / x) * w
  }
  const kernel = (/** @type {number} */ d) => {
    const u = Math.abs(d) * perUnit,
      i = Math.floor(u)
    return i >= table.length - 1
      ? 0
      : table[i] + (u - i) * (table[i + 1] - table[i])
  }
  let buf = new Float32Array(4096),
    len = half,
    pos = half
  return {
    /** @param {Float32Array} out @param {(n: number) => Float32Array} pull */
    process(out, pull) {
      const need = Math.floor(pos + (out.length - 1) * step) + half + 2
      if (need > buf.length) {
        const b = new Float32Array(need * 2)
        b.set(buf.subarray(0, len))
        buf = b
      }
      if (need > len) {
        buf.set(pull(need - len), len)
        len = need
      }
      for (let k = 0; k < out.length; k++) {
        const c = pos + k * step,
          i0 = Math.floor(c) - half + 1
        let s = 0
        for (let i = i0; i <= i0 + 2 * half - 1; i++)
          s += buf[i] * kernel(c - i)
        out[k] = s
      }
      pos += out.length * step
      const drop = Math.floor(pos) - half
      buf.copyWithin(0, drop, len)
      len -= drop
      pos -= drop
    },
  }
}

// --- loudness: ITU-R BS.1770 K-weighting, momentary = 400 ms rectangular window (EBU Tech 3341) ---

/** The two K-weighting biquads [b0, b1, b2, a1, a2] at fs, designed as libebur128 does for any rate. */
export function kWeighting(fs) {
  let f0 = 1681.974450955533,
    Q = 0.7071752369554196
  let K = Math.tan((Math.PI * f0) / fs)
  const Vh = 10 ** (3.999843853973347 / 20),
    Vb = Vh ** 0.4996667741545416,
    a0 = 1 + K / Q + K * K
  const shelf = [
    (Vh + (Vb * K) / Q + K * K) / a0,
    (2 * (K * K - Vh)) / a0,
    (Vh - (Vb * K) / Q + K * K) / a0,
    (2 * (K * K - 1)) / a0,
    (1 - K / Q + K * K) / a0,
  ]
  f0 = 38.13547087602444
  Q = 0.5003270373238773
  K = Math.tan((Math.PI * f0) / fs)
  const d = 1 + K / Q + K * K
  const highpass = [1, -2, 1, (2 * (K * K - 1)) / d, (1 - K / Q + K * K) / d]
  return [shelf, highpass]
}

// what every sound the user hears is levelled to: the editor's preview and the tutorial's labs
export const TARGET_LUFS = -15
export const MAX_GAIN_DB = 6 // a quiet sound is raised at most this much, so a silent one stays silent
// a keyed carrier at TL 127 still leaks about -49 LUFS through the emulated DAC (ym3438.c:986): below this, no gain at all
export const FLOOR_LUFS = -40
/** Linear gain that brings a sound measured at `lufs` to TARGET_LUFS, within the cap and the floor. */
export const levelGain = (/** @type {number} */ lufs) =>
  lufs < FLOOR_LUFS
    ? 1
    : Math.min(10 ** (MAX_GAIN_DB / 20), 10 ** ((TARGET_LUFS - lufs) / 20))

/**
 * Largest momentary loudness of a mono signal, in LUFS; -Infinity for digital silence.
 * @param {Float32Array} x
 * @param {number} fs
 */
export function momentaryMax(x, fs) {
  const y = new Float64Array(x.length)
  y.set(x)
  for (const [b0, b1, b2, a1, a2] of kWeighting(fs)) {
    let x1 = 0,
      x2 = 0,
      y1 = 0,
      y2 = 0
    for (let i = 0; i < y.length; i++) {
      const v = y[i],
        o = b0 * v + b1 * x1 + b2 * x2 - a1 * y1 - a2 * y2
      x2 = x1
      x1 = v
      y2 = y1
      y1 = o
      y[i] = o
    }
  }
  const win = Math.min(y.length, Math.round(0.4 * fs)),
    hop = Math.round(0.1 * fs)
  let best = 0
  for (let a = 0; a + win <= y.length; a += hop) {
    let s = 0
    for (let i = a; i < a + win; i++) s += y[i] * y[i]
    best = Math.max(best, s / win)
  }
  return best > 0 ? -0.691 + 10 * Math.log10(best) : -Infinity
}
