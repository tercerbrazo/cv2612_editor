import React from 'react'
import { cents } from './pitch'
import { fmtC, NOTE_NAMES, type NoteResult, tetHz } from './tuning'

const W = 360
const H = 150
const PAD = { l: 44, r: 12, t: 10, b: 22 }
const TICK_STEPS = [1, 2, 5, 10, 25, 50, 100, 250, 500, 1200]

// Cents vs A4 = 440 per note; the dashed line is where the firmware puts a nominal unit,
// the band what the resonator allows around it.
export default function TuningChart({
  results,
  band,
}: {
  results: readonly NoteResult[]
  band: number
}) {
  const model = results.map((r) => cents(r.modelHz, tetHz(r.note)))
  const got = results.map((r) => r.centsVsTet)
  const ys = [0, ...model.map((m) => m + band), ...model.map((m) => m - band)]
  for (const g of got) if (g !== null) ys.push(g)
  const lo = Math.min(...ys)
  const hi = Math.max(...ys)
  const step = TICK_STEPS.find((s) => (hi - lo) / s <= 5) ?? 1200
  const y0 = Math.floor(lo / step) * step
  const y1 = Math.ceil(hi / step) * step
  const notes = results.map((r) => r.note)
  const n0 = Math.min(...notes)
  const n1 = Math.max(...notes)
  const x = (n: number) =>
    PAD.l + ((n - n0) / (n1 - n0 || 1)) * (W - PAD.l - PAD.r)
  const y = (c: number) =>
    PAD.t + ((y1 - c) / (y1 - y0 || 1)) * (H - PAD.t - PAD.b)
  const ticks: number[] = []
  for (let t = y0; t <= y1 + 1e-9; t += step) ticks.push(t)
  const line = (vals: number[]) =>
    vals
      .map(
        (v, k) =>
          `${k ? 'L' : 'M'}${x(notes[k]).toFixed(1)},${y(v).toFixed(1)}`,
      )
      .join('')
  const bandPath = `${line(model.map((m) => m + band))}${model
    .map((m, k) => ({ m, k }))
    .reverse()
    .map(({ m, k }) => `L${x(notes[k]).toFixed(1)},${y(m - band).toFixed(1)}`)
    .join('')}Z`
  return (
    <figure className="tuning-chart">
      <svg
        viewBox={`0 0 ${W} ${H}`}
        role="img"
        aria-label="Cents off A4 = 440 Hz per note"
      >
        <path className="band" d={bandPath} />
        {ticks.map((t) => (
          <g key={t}>
            <line
              className={t === 0 ? 'zero' : 'grid'}
              x1={PAD.l}
              x2={W - PAD.r}
              y1={y(t)}
              y2={y(t)}
            />
            <text className="tick" x={PAD.l - 4} y={y(t) + 3} textAnchor="end">
              {t > 0 ? `+${t}` : t}
            </text>
          </g>
        ))}
        <path className="model" d={line(model)} />
        {results.map((r, k) => (
          <g key={r.note}>
            <text className="tick" x={x(r.note)} y={H - 6} textAnchor="middle">
              {NOTE_NAMES[r.note]}
            </text>
            {got[k] !== null ? (
              <circle
                className="dot"
                cx={x(r.note)}
                cy={y(got[k] as number)}
                r={4.5}
              >
                <title>
                  {`${NOTE_NAMES[r.note]}: ${(r.hz as number).toFixed(2)} Hz, ${fmtC(got[k] as number, 2)} (firmware: ${fmtC(model[k], 2)})`}
                </title>
              </circle>
            ) : (
              <text
                className="missing"
                x={x(r.note)}
                y={y(0) - 6}
                textAnchor="middle"
              >
                ?
                <title>{`${NOTE_NAMES[r.note]}: ${r.reason ?? 'no pitch'}`}</title>
              </text>
            )}
          </g>
        ))}
      </svg>
      <figcaption>
        <span>
          <span className="key dot" /> measured
        </span>
        <span>
          <span className="key model" /> firmware, nominal unit
        </span>
        <span>
          <span className="key band" /> resonator tolerance (±{band.toFixed(1)}{' '}
          c)
        </span>
      </figcaption>
    </figure>
  )
}
