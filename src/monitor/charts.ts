// Strip-chart series, canvas drawing and per-series window stats.
import { THEME } from '../theme.gen'
import { freqHz, type MonitorState } from './frames'
import { type CvLine, type ModLine } from './parsers'

export const WINDOW_MS = 30000 // strip charts show the last ~30s
export const FRAME_MS = 33 // ~30fps
// series colors follow the editor's convention: X=red, Y=green, Z=blue
const C_PRIMARY = THEME.primary
const C_X = THEME.red
const C_Y = THEME.green
const C_Z = THEME.sky
const C_W = THEME.yellow
const C_P = THEME.orange
const C_F = THEME.teal

// every sample carries exactly one parsed line or binary frame; accessors
// prefer the richer CV line, then the DBG_STATE frame, then the MOD line
export type Sample = {
  rt: number
  cv: CvLine | null
  mod: ModLine | null
  st: MonitorState | null
}

const pick = (
  s: Sample,
  fromCv: (d: CvLine) => number,
  fromMod?: (m: ModLine) => number,
  fromSt?: (st: MonitorState) => number,
): number | null => {
  if (s.cv) return fromCv(s.cv)
  if (s.st && fromSt) return fromSt(s.st)
  if (s.mod && fromMod) return fromMod(s.mod)
  return null
}

export type SeriesCfg = {
  label: string
  color: string
  min: number
  max: number
  get: (s: Sample) => number | null
  conn?: (s: Sample) => boolean
  // trimmer wiper-open probe (jackFlags bits 5-7): true = the pot's wiper
  // is physically disconnected — the legend chip turns red while open
  open?: (s: Sample) => boolean
  display?: (s: Sample) => string
}

export type ChartCfg = { title: string; series: SeriesCfg[] }

export const CHARTS: ChartCfg[] = [
  {
    title: 'PATCH knob K + trimmers aX/aY/aZ (-128..127)',
    series: [
      {
        label: 'K',
        color: C_PRIMARY,
        min: -128,
        max: 127,
        get: (s) =>
          pick(
            s,
            (d) => d.k,
            (m) => m.k,
            (st) => st.k,
          ),
      },
      {
        label: 'aX',
        color: C_X,
        min: -128,
        max: 127,
        get: (s) =>
          pick(
            s,
            (d) => d.ax,
            (m) => m.ax,
            (st) => st.ax,
          ),
        open: (s) => s.st?.axOpen ?? false,
      },
      {
        label: 'aY',
        color: C_Y,
        min: -128,
        max: 127,
        get: (s) =>
          pick(
            s,
            (d) => d.ay,
            (m) => m.ay,
            (st) => st.ay,
          ),
        open: (s) => s.st?.ayOpen ?? false,
      },
      {
        label: 'aZ',
        color: C_Z,
        min: -128,
        max: 127,
        get: (s) =>
          pick(
            s,
            (d) => d.az,
            (m) => m.az,
            (st) => st.az,
          ),
        open: (s) => s.st?.azOpen ?? false,
      },
    ],
  },
  {
    title: 'CV inputs X/Y/Z (0..255 — top ticks = jack connected)',
    series: [
      {
        label: 'X',
        color: C_X,
        min: 0,
        max: 255,
        get: (s) =>
          pick(
            s,
            (d) => d.x,
            (m) => m.raw >> 2,
            (st) => st.x,
          ),
        conn: (s) =>
          s.cv ? s.cv.xConn : (s.st?.xConn ?? s.mod?.rawConn ?? false),
      },
      {
        label: 'Y',
        color: C_Y,
        min: 0,
        max: 255,
        get: (s) =>
          pick(
            s,
            (d) => d.y,
            undefined,
            (st) => st.y,
          ),
        conn: (s) => (s.cv ? s.cv.yConn : (s.st?.yConn ?? false)),
      },
      {
        label: 'Z',
        color: C_Z,
        min: 0,
        max: 255,
        get: (s) =>
          pick(
            s,
            (d) => d.z,
            undefined,
            (st) => st.z,
          ),
        conn: (s) => (s.cv ? s.cv.zConn : (s.st?.zConn ?? false)),
      },
    ],
  },
  {
    title: 'Effective mod w/x/y/z (-128..127)',
    series: [
      {
        label: 'w',
        color: C_W,
        min: -128,
        max: 127,
        get: (s) =>
          pick(
            s,
            (d) => d.modW,
            (m) => m.w,
            (st) => st.modW,
          ),
      },
      {
        label: 'x',
        color: C_X,
        min: -128,
        max: 127,
        get: (s) =>
          pick(
            s,
            (d) => d.modX,
            (m) => m.x,
            (st) => st.modX,
          ),
      },
      {
        label: 'y',
        color: C_Y,
        min: -128,
        max: 127,
        get: (s) =>
          pick(
            s,
            (d) => d.modY,
            undefined,
            (st) => st.modY,
          ),
      },
      {
        label: 'z',
        color: C_Z,
        min: -128,
        max: 127,
        get: (s) =>
          pick(
            s,
            (d) => d.modZ,
            undefined,
            (st) => st.modZ,
          ),
      },
    ],
  },
  {
    title:
      'Pitch: P raw (0..1023) / final CV / F as Hz (log scale, DBG_CV only)',
    series: [
      {
        label: 'P',
        color: C_P,
        min: 0,
        max: 1023,
        get: (s) =>
          pick(
            s,
            (d) => d.pitchRaw,
            undefined,
            (st) => st.pitchRaw,
          ),
      },
      {
        label: 'CV',
        color: C_PRIMARY,
        min: 0,
        max: 1536,
        get: (s) =>
          pick(
            s,
            (d) => d.cv,
            undefined,
            (st) => st.cv,
          ),
      },
      {
        label: 'F',
        color: C_F,
        min: Math.log2(8), // ~8 Hz
        max: Math.log2(9000), // ~9 kHz
        get: (s) =>
          pick(
            s,
            (d) => Math.log2(Math.max(1, freqHz(d.cv))),
            undefined,
            // DBG_CV's ASCII line is compiled out under DBG_STATE, so derive
            // the frequency from the binary stream's cv instead.
            (st) => Math.log2(Math.max(1, freqHz(st.cv))),
          ),
        display: (s) =>
          s.cv
            ? `${freqHz(s.cv.cv).toFixed(1)}Hz`
            : s.st
              ? `${freqHz(s.st.cv).toFixed(1)}Hz`
              : '—',
      },
    ],
  },
]

// ---------------------------------------------------------------------------
// canvas strip chart, decimated to pixel columns
// ---------------------------------------------------------------------------
export const drawChart = (
  canvas: HTMLCanvasElement,
  samples: Sample[],
  now: number,
  cfg: ChartCfg,
) => {
  const dpr = window.devicePixelRatio || 1
  const w = canvas.clientWidth
  const h = canvas.clientHeight
  if (!w || !h) return
  const pw = Math.round(w * dpr)
  const ph = Math.round(h * dpr)
  if (canvas.width !== pw || canvas.height !== ph) {
    canvas.width = pw
    canvas.height = ph
  }
  const ctx = canvas.getContext('2d')
  if (!ctx) return
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0)
  ctx.fillStyle = THEME.grey9
  ctx.fillRect(0, 0, w, h)

  const t0 = now - WINDOW_MS
  const pad = 4
  const yOf = (v: number, s: SeriesCfg) => {
    const n = Math.max(0, Math.min(1, (v - s.min) / (s.max - s.min)))
    return h - pad - n * (h - 2 * pad)
  }

  // grid: horizontal quarters + a vertical line every 5s
  ctx.strokeStyle = THEME.grey16
  ctx.lineWidth = 1
  ctx.beginPath()
  for (let i = 1; i < 4; i++) {
    const y = Math.round((h * i) / 4) + 0.5
    ctx.moveTo(0, y)
    ctx.lineTo(w, y)
  }
  for (let ts = Math.ceil(t0 / 5000) * 5000; ts <= now; ts += 5000) {
    const x = Math.round(((ts - t0) / WINDOW_MS) * w) + 0.5
    ctx.moveTo(x, 0)
    ctx.lineTo(x, h)
  }
  ctx.stroke()

  // zero line for bipolar charts
  const bipolar = cfg.series.find((s) => s.min < 0 && s.max > 0)
  if (bipolar) {
    ctx.strokeStyle = THEME.grey27
    ctx.beginPath()
    const y = Math.round(yOf(0, bipolar)) + 0.5
    ctx.moveTo(0, y)
    ctx.lineTo(w, y)
    ctx.stroke()
  }

  // pass 1: decimate every series to pixel columns (min/max/last) and
  // gather window min/max + latest jack state. Disconnected samples carry
  // no value (the line gaps there) but still feed the top connection ticks.
  const perSeries = cfg.series.map((s) => {
    const colMin = new Float64Array(w).fill(Number.NaN)
    const colMax = new Float64Array(w)
    const colLast = new Float64Array(w)
    const colConn = s.conn ? new Uint8Array(w) : null
    const colDisc = s.conn ? new Uint8Array(w) : null
    let vMin = Number.POSITIVE_INFINITY
    let vMax = Number.NEGATIVE_INFINITY
    let hasData = false
    let lastConn = true
    for (const smp of samples) {
      const x = Math.floor(((smp.rt - t0) / WINDOW_MS) * w)
      if (x < 0 || x >= w) continue
      const v = s.get(smp)
      if (v === null) continue
      const isConn = s.conn ? s.conn(smp) : true
      lastConn = isConn
      if (colConn && isConn) colConn[x] = 1
      if (!isConn) {
        // jack unplugged: mark the column so the line breaks instead of
        // holding across the disconnection
        if (colDisc) colDisc[x] = 1
        continue
      }
      hasData = true
      if (v < vMin) vMin = v
      if (v > vMax) vMax = v
      if (Number.isNaN(colMin[x])) {
        colMin[x] = v
        colMax[x] = v
      } else {
        if (v < colMin[x]) colMin[x] = v
        if (v > colMax[x]) colMax[x] = v
      }
      colLast[x] = v
    }
    return {
      colMin,
      colMax,
      colLast,
      colConn,
      colDisc,
      vMin,
      vMax,
      hasData,
      lastConn,
    }
  })

  // min/max watermarks only while the chart stays readable
  const activeCount = perSeries.filter((d) => d.hasData && d.lastConn).length
  const withWatermarks = activeCount <= 3

  cfg.series.forEach((s, si) => {
    const d = perSeries[si]

    // thin dashed lines at the window min/max of this channel
    if (withWatermarks && d.hasData && d.lastConn) {
      ctx.save()
      ctx.strokeStyle = s.color
      ctx.globalAlpha = 0.35
      ctx.setLineDash([4, 4])
      ctx.beginPath()
      const yTop = Math.round(yOf(d.vMax, s)) + 0.5
      const yBot = Math.round(yOf(d.vMin, s)) + 0.5
      ctx.moveTo(0, yTop)
      ctx.lineTo(w, yTop)
      if (yBot !== yTop) {
        ctx.moveTo(0, yBot)
        ctx.lineTo(w, yBot)
      }
      ctx.stroke()
      ctx.restore()
    }

    // step/hold line through column values: MOD-only telemetry is sparse
    // (~2Hz today, maybe 4Hz soon), so hold the last value horizontally
    // across gaps instead of interpolating diagonally
    ctx.strokeStyle = s.color
    ctx.lineWidth = 1.25
    ctx.beginPath()
    let started = false
    let prevY = 0
    for (let x = 0; x < w; x++) {
      if (Number.isNaN(d.colMin[x])) {
        // a column with only-disconnected samples breaks the line (gap)
        if (d.colDisc?.[x]) started = false
        continue
      }
      const y = yOf(d.colLast[x], s)
      if (started) {
        ctx.lineTo(x + 0.5, prevY)
        ctx.lineTo(x + 0.5, y)
      } else {
        ctx.moveTo(x + 0.5, y)
        started = true
      }
      prevY = y
    }
    ctx.stroke()

    // faint vertical band where a column holds multiple values
    ctx.globalAlpha = 0.45
    ctx.beginPath()
    for (let x = 0; x < w; x++) {
      if (Number.isNaN(d.colMin[x]) || d.colMax[x] - d.colMin[x] <= 0) continue
      ctx.moveTo(x + 0.5, yOf(d.colMin[x], s))
      ctx.lineTo(x + 0.5, yOf(d.colMax[x], s))
    }
    ctx.stroke()
    ctx.globalAlpha = 1

    // jack-connected ticks along the top edge (one row per series)
    if (d.colConn) {
      ctx.fillStyle = s.color
      for (let x = 0; x < w; x++) {
        if (d.colConn[x]) ctx.fillRect(x, 2 + si * 4, 1, 3)
      }
    }
  })
}

// ---------------------------------------------------------------------------
// per-channel window stats (min/max/pp + σΔ noise estimate), ~2Hz refresh
// ---------------------------------------------------------------------------
export type SeriesStats = { min: number; max: number; pp: number; sd: number }

export const computeStats = (
  samples: Sample[],
  now: number,
): (SeriesStats | null)[][] => {
  const t0 = now - WINDOW_MS
  return CHARTS.map((cfg) =>
    cfg.series.map((s) => {
      let min = Number.POSITIVE_INFINITY
      let max = Number.NEGATIVE_INFINITY
      let n = 0
      // σΔ = stddev of successive differences: flags noisy/dying pots even
      // when the absolute range looks sane
      let prev: number | null = null
      let dSum = 0
      let dSum2 = 0
      let dN = 0
      for (const smp of samples) {
        if (smp.rt < t0) continue
        const v = s.get(smp)
        if (v === null) continue
        n++
        if (v < min) min = v
        if (v > max) max = v
        if (prev !== null) {
          const d = v - prev
          dSum += d
          dSum2 += d * d
          dN++
        }
        prev = v
      }
      if (n === 0) return null
      const sd =
        dN > 0 ? Math.sqrt(Math.max(0, dSum2 / dN - (dSum / dN) ** 2)) : 0
      return { min, max, pp: max - min, sd }
    }),
  )
}

export const fmtStat = (v: number): string =>
  Number.isInteger(v)
    ? String(v)
    : Math.abs(v) < 10
      ? v.toFixed(1)
      : String(Math.round(v))

export const fmtSigma = (v: number): string =>
  v >= 10 ? String(Math.round(v)) : v >= 1 ? v.toFixed(1) : v.toFixed(2)
