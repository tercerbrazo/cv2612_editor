// Pitch of a held note from a recording: YIN per frame, then a long-lag refinement over the
// stable stretch. Pure: no audio APIs, so synthetic signals test it exactly.

export const cents = (hz: number, refHz: number): number =>
  1200 * Math.log2(hz / refHz)

export const ESTIMATOR = {
  minHz: 40,
  maxHz: 2200,
  // de Cheveigné & Kawahara 2002 use 0.1-0.15; a clean module note dips far below
  yinThreshold: 0.15,
  // a frame whose best dip stays above this is noise, not a pitch
  maxAperiodicity: 0.3,
  // frames further than this from the median are a transient or another pitch
  stableCents: 25,
  minStableFraction: 0.6,
} as const

type Frame = { hz: number; aperiodicity: number }

const parabolicOffset = (a: number, b: number, c: number): number => {
  const den = a - 2 * b + c
  return den > 0 ? (0.5 * (a - c)) / den : 0
}

// one YIN frame starting at `at`: window w, lags up to maxLag; hz in cycles per sample
function yinFrame(
  x: Float32Array,
  at: number,
  w: number,
  minLag: number,
  maxLag: number,
): Frame | null {
  if (at + w + maxLag + 1 > x.length) return null
  const d = new Float64Array(maxLag + 2)
  for (let tau = 1; tau <= maxLag + 1; tau++) {
    let s = 0
    for (let j = 0; j < w; j++) {
      const v = x[at + j] - x[at + j + tau]
      s += v * v
    }
    d[tau] = s
  }
  const cmnd = new Float64Array(maxLag + 2)
  cmnd[0] = 1
  let run = 0
  for (let tau = 1; tau <= maxLag + 1; tau++) {
    run += d[tau]
    cmnd[tau] = run > 0 ? (d[tau] * tau) / run : 1
  }
  let best = -1
  for (let tau = minLag; tau <= maxLag; tau++) {
    if (cmnd[tau] < ESTIMATOR.yinThreshold) {
      while (tau + 1 <= maxLag && cmnd[tau + 1] < cmnd[tau]) tau++
      best = tau
      break
    }
  }
  if (best < 0) {
    best = minLag
    for (let tau = minLag; tau <= maxLag; tau++)
      if (cmnd[tau] < cmnd[best]) best = tau
  }
  const t =
    best +
    parabolicOffset(cmnd[best - 1] ?? cmnd[best], cmnd[best], cmnd[best + 1])
  return { hz: t > 0 ? 1 / t : 0, aperiodicity: cmnd[best] }
}

const median = (v: number[]): number => {
  const s = [...v].sort((a, b) => a - b)
  const m = s.length >> 1
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2
}

// mean squared difference at lag tau over the first n samples
const msd = (x: Float32Array, tau: number, n: number): number => {
  let s = 0
  for (let j = 0; j < n; j++) {
    const v = x[j] - x[j + tau]
    s += v * v
  }
  return s / n
}

// period refined at ever larger multiples: the dip at M periods pins the period M times finer
function refinePeriod(x: Float32Array, period: number): number {
  let t = period
  for (let m = 2; m * t <= x.length / 2; m *= 2) {
    const centre = Math.round(m * t)
    const n = x.length - centre - 3
    if (n < x.length / 4) break
    let best = centre
    let bestV = msd(x, centre, n)
    for (let tau = centre - 2; tau <= centre + 2; tau++) {
      const v = msd(x, tau, n)
      if (v < bestV) {
        bestV = v
        best = tau
      }
    }
    const off = parabolicOffset(msd(x, best - 1, n), bestV, msd(x, best + 1, n))
    t = (best + off) / m
  }
  return t
}

type PitchEstimate =
  | {
      ok: true
      hz: number
      frames: number
      stable: number
      // spread of the stable frames, in cents (standard deviation)
      spreadCents: number
      aperiodicity: number
      rms: number
    }
  | { ok: false; reason: string; rms: number; frames: number; stable: number }

export const rmsOf = (x: Float32Array): number => {
  let s = 0
  for (const v of x) s += v * v
  return x.length ? Math.sqrt(s / x.length) : 0
}

export function estimatePitch(
  input: Float32Array,
  sampleRate: number,
): PitchEstimate {
  let mean = 0
  for (const v of input) mean += v
  mean /= input.length || 1
  const x = input.map((v) => v - mean)
  const rms = rmsOf(x)
  const minLag = Math.floor(sampleRate / ESTIMATOR.maxHz)
  const maxLag = Math.ceil(sampleRate / ESTIMATOR.minHz)
  const w = maxLag
  const hop = w >> 1
  const frames: Frame[] = []
  for (let at = 0; ; at += hop) {
    const f = yinFrame(x, at, w, minLag, maxLag)
    if (!f) break
    frames.push({ hz: f.hz * sampleRate, aperiodicity: f.aperiodicity })
  }
  const periodic = frames.filter(
    (f) => f.aperiodicity <= ESTIMATOR.maxAperiodicity && f.hz > 0,
  )
  if (periodic.length === 0)
    return {
      ok: false,
      reason: frames.length ? 'no periodic frame' : 'recording too short',
      rms,
      frames: frames.length,
      stable: 0,
    }
  const mid = median(periodic.map((f) => f.hz))
  const stable = periodic.filter(
    (f) => Math.abs(cents(f.hz, mid)) <= ESTIMATOR.stableCents,
  )
  if (stable.length < ESTIMATOR.minStableFraction * frames.length)
    return {
      ok: false,
      reason: `${stable.length} of ${frames.length} frames stable`,
      rms,
      frames: frames.length,
      stable: stable.length,
    }
  const c = stable.map((f) => cents(f.hz, mid))
  const cm = c.reduce((a, b) => a + b, 0) / c.length
  const spreadCents = Math.sqrt(
    c.reduce((a, b) => a + (b - cm) ** 2, 0) / c.length,
  )
  const hz = sampleRate / refinePeriod(x, sampleRate / mid)
  return {
    ok: true,
    hz,
    frames: frames.length,
    stable: stable.length,
    spreadCents,
    aperiodicity: median(stable.map((f) => f.aperiodicity)),
    rms,
  }
}

// frames delivered per wall-clock second over [ms, frames] arrival points; a busy main thread
// only ever delays arrivals, so the earliest arrival near each end is the one on the clock
export function deliveredRate(points: readonly [number, number][]): number {
  const n = points.length
  if (n < 2) return Number.NaN
  const q = Math.max(1, Math.floor(n / 4))
  let a = points[0]
  let b = points[n - 1]
  for (let pass = 0; pass < 2; pass++) {
    const perMs = (b[1] - a[1]) / (b[0] - a[0])
    if (!(perMs > 0)) return Number.NaN
    const lag = (p: readonly [number, number]) => p[0] - p[1] / perMs
    const earliest = (from: number, to: number) =>
      points.slice(from, to).reduce((x, y) => (lag(y) < lag(x) ? y : x))
    a = earliest(0, q)
    b = earliest(n - q, n)
  }
  return b[0] > a[0] ? ((b[1] - a[1]) / (b[0] - a[0])) * 1000 : Number.NaN
}

export const db = (ratio: number): number => 20 * Math.log10(ratio)
