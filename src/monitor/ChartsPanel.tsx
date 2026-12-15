import React, { useEffect, useRef } from 'react'
import { THEME } from '../theme.gen'
import {
  CHARTS,
  computeStats,
  drawChart,
  FRAME_MS,
  fmtSigma,
  fmtStat,
  type Sample,
  type SeriesStats,
} from './charts'

export const ChartsPanel = ({
  samplesRef,
  visible,
  legendSample,
}: {
  samplesRef: React.MutableRefObject<Sample[]>
  visible: boolean
  // legends read from whatever telemetry is available (CV preferred)
  legendSample: Sample
}) => {
  // per-chart per-series window stats, recomputed at ~2Hz
  const statsRef = useRef<(SeriesStats | null)[][]>(
    CHARTS.map((c) => c.series.map(() => null)),
  )

  const canvasEls = useRef<(HTMLCanvasElement | null)[]>([])
  const visibleRef = useRef(visible)
  visibleRef.current = visible

  // window stats refresh (~2Hz, deliberately decoupled from the 30fps
  // chart redraw — stats don't need per-frame precision)
  // biome-ignore lint/correctness/useExhaustiveDependencies: samplesRef is a ref, read fresh on every tick
  useEffect(() => {
    const id = setInterval(() => {
      if (!visibleRef.current) return
      statsRef.current = computeStats(samplesRef.current, performance.now())
    }, 500)
    return () => clearInterval(id)
  }, [])

  // chart redraw loop (~30fps, skipped while the tab is hidden)
  // biome-ignore lint/correctness/useExhaustiveDependencies: samplesRef is a ref, read fresh on every frame
  useEffect(() => {
    let raf = 0
    let last = 0
    const loop = (ts: number) => {
      raf = requestAnimationFrame(loop)
      if (!visibleRef.current) return
      if (ts - last < FRAME_MS) return
      last = ts
      const now = performance.now()
      CHARTS.forEach((cfg, i) => {
        const canvas = canvasEls.current[i]
        if (canvas) drawChart(canvas, samplesRef.current, now, cfg)
      })
    }
    raf = requestAnimationFrame(loop)
    return () => cancelAnimationFrame(raf)
  }, [])

  return (
    <div className="charts">
      {CHARTS.map((cfg, i) => (
        <div className="chart" key={cfg.title}>
          <h5>{cfg.title}</h5>
          <canvas
            ref={(el) => {
              canvasEls.current[i] = el
            }}
          />
          <div className="legend">
            {cfg.series.map((s) => {
              const v = s.get(legendSample)
              // connection-aware chips: null = series has no jack
              const connected = s.conn ? s.conn(legendSample) : null
              // wiper-open probe: red chip + ⚠ while the pot is open
              const open = s.open ? s.open(legendSample) : false
              const cls = connected === null ? '' : connected ? 'on' : 'off'
              return (
                <span
                  key={s.label}
                  className={cls}
                  style={
                    open
                      ? { color: THEME.red }
                      : connected
                        ? { color: s.color }
                        : undefined
                  }
                  title={
                    open
                      ? `trimmer ${s.label} disconnected (wiper open)`
                      : undefined
                  }
                >
                  <i
                    style={{
                      background: open
                        ? THEME.red
                        : connected === false
                          ? THEME.grey33
                          : s.color,
                    }}
                  />
                  {s.label}
                  {open ? '⚠' : ''}
                  {v !== null
                    ? `:${s.display ? s.display(legendSample) : Math.round(v)}`
                    : ''}
                </span>
              )
            })}
          </div>
          <div className="stats">
            {cfg.series.map((s, si) => {
              const stt = statsRef.current[i][si]
              const off = s.conn ? !s.conn(legendSample) : false
              return (
                <span key={s.label} className={off ? 'off' : ''}>
                  <b>{s.label}</b>{' '}
                  {stt
                    ? `${fmtStat(stt.min)}…${fmtStat(stt.max)} pp:${fmtStat(
                        stt.pp,
                      )} σΔ:${fmtSigma(stt.sd)}`
                    : '—'}
                </span>
              )
            })}
          </div>
        </div>
      ))}
    </div>
  )
}
