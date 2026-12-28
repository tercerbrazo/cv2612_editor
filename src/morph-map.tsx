import React from 'react'
import {
  AXIS_SPAN,
  morphMap,
  positionText,
  sceneColour,
} from './utils/morphMap'
import { fieldOf, valueNames } from './utils/morphOptions'

const SCENES = 'ABCD'
// drawn, not the ♪ glyph: some fonts render that as a colour emoji
const NoteIcon = () => (
  <svg className="note-icon" viewBox="0 0 10 12" aria-hidden="true">
    <ellipse
      cx="3.6"
      cy="9.6"
      rx="2.8"
      ry="2"
      transform="rotate(-20 3.6 9.6)"
    />
    <rect x="5.7" y="1" width="1.1" height="8.6" />
    <path d="M6.8 1c1.6.6 2.8 1.8 2.4 4-.4-1.3-1.2-1.9-2.4-2.1z" />
  </svg>
)
const H = 10
const THIN_TOP = 3
const THIN_H = 4
const OCTAVE_STEP = 6
const pct = (x: number) => `${(x / AXIS_SPAN) * 100}%`

type LaneKind = 'glide' | 'steps' | 'octaves'
type Map = ReturnType<typeof morphMap>

// one parameter family along the knob: glide = thin gradient with the pure zones tall; steps = the scene that holds
// each stretch between cuts; octaves = glide with MUL's octave stairs
// each scene's colour where its weight is whole, shading in between: the glide lanes' fill
// the letter stays in the text grey (magenta on the dark surface is 4.27:1); its colour goes under it
export const SceneLetter = ({
  scene,
  className = '',
  style,
}: {
  scene: number
  className?: string
  style?: React.CSSProperties
}) => (
  <span
    className={`scene-letter ${className}`}
    style={{ ...style, borderBottomColor: sceneColour(scene) }}
  >
    {SCENES[scene]}
  </span>
)

export const SceneGradient = ({ id, map }: { id: string; map: Map }) => (
  <svg className="defs" aria-hidden="true">
    <defs>
      <linearGradient
        id={id}
        gradientUnits="userSpaceOnUse"
        x1={0}
        x2={AXIS_SPAN}
      >
        {map.shapes.flatMap((pts, sc) =>
          pts
            .filter(([, w]) => w === 1)
            .map(([x]) => (
              <stop
                key={`${SCENES[sc]}-${x}`}
                offset={x / AXIS_SPAN}
                stopColor={sceneColour(sc)}
              />
            )),
        )}
      </linearGradient>
    </defs>
  </svg>
)

export const Lane = ({
  map,
  kind,
  gradient,
}: {
  map: Map
  kind: LaneKind
  gradient: string
}) => {
  const { shapes, cuts } = map
  const zones = shapes
    .map((pts, sc) => {
      const xs = pts.filter(([, w]) => w === 1).map(([x]) => x)
      return { sc, x0: Math.min(...xs), x1: Math.max(...xs) }
    })
    .filter(({ x0, x1 }) => x1 > x0)
  const edges = [0, ...cuts, AXIS_SPAN]
  return (
    <svg
      viewBox={`0 0 ${AXIS_SPAN} ${H}`}
      preserveAspectRatio="none"
      aria-hidden="true"
    >
      {kind === 'steps' ? (
        edges
          .slice(1)
          .map((x1, sc) => (
            <rect
              key={SCENES[sc]}
              className="step"
              x={edges[sc]}
              y={0}
              width={x1 - edges[sc]}
              height={H}
              fill={sceneColour(sc)}
            />
          ))
      ) : (
        <>
          <rect
            className="thin"
            x={0}
            y={THIN_TOP}
            width={AXIS_SPAN}
            height={THIN_H}
            fill={`url(#${gradient})`}
          />
          {kind === 'octaves' &&
            Array.from(
              { length: Math.floor(AXIS_SPAN / OCTAVE_STEP) },
              (_, i) => (i + 1) * OCTAVE_STEP,
            ).map((x) => (
              <line
                key={x}
                className="octave"
                x1={x}
                x2={x}
                y1={THIN_TOP - 1}
                y2={THIN_TOP + THIN_H + 1}
              />
            ))}
          {zones.map(({ sc, x0, x1 }) => (
            <rect
              key={SCENES[sc]}
              className="zone"
              x={x0}
              y={0}
              width={x1 - x0}
              height={H}
              fill={sceneColour(sc)}
            />
          ))}
        </>
      )}
    </svg>
  )
}

// The knob's travel for an options code, one lane per parameter family, so each option changes a lane you can see
const MorphMapView = ({ code }: { code: number }) => {
  const map = morphMap(code)
  const { marks, cuts } = map
  const [at, setAt] = React.useState<number | null>(null)
  const lanesRef = React.useRef<HTMLDivElement>(null)
  // pointer x over the lanes' plot column, in axis units; null off the plot
  const pointAt = (ev: React.PointerEvent) => {
    const lane = lanesRef.current?.querySelector('.lane')
    if (!lane) return
    const r = lane.getBoundingClientRect()
    const x = ((ev.clientX - r.left) / r.width) * AXIS_SPAN
    setAt(x < 0 || x > AXIS_SPAN ? null : Math.round(x))
  }
  const step = (ev: React.KeyboardEvent) => {
    const d = ev.key === 'ArrowRight' ? 1 : ev.key === 'ArrowLeft' ? -1 : 0
    if (!d) return
    ev.preventDefault()
    setAt((x) =>
      Math.min(
        AXIS_SPAN,
        Math.max(0, (x ?? AXIS_SPAN / 2) + d * (ev.shiftKey ? 16 : 2)),
      ),
    )
  }
  const gradient = `morph-map-fill-${React.useId().replace(/:/g, '')}`
  const name = (f: Parameters<typeof fieldOf>[1]) =>
    valueNames(f)[fieldOf(code, f)]
  const keep = name('keep') === 'ON'
  const perNote = keep || name('al_switch') === 'NEXT_NOTE'
  const mdf = name('mdf')
  const mdfKind: LaneKind =
    keep || mdf === 'JUMP_WITH_ALGORITHM'
      ? 'steps'
      : mdf === 'OCTAVE_STEPS'
        ? 'octaves'
        : 'glide'
  const lanes: [string, LaneKind][] = [
    ['levels, envelopes', 'glide'],
    ['MUL · DT · FB', mdfKind],
    ['AL · RS · AM', 'steps'],
  ]
  return (
    <div className="morph-map">
      <SceneGradient id={gradient} map={map} />
      <div
        className="morph-map-lanes"
        ref={lanesRef}
        role="slider"
        tabIndex={0}
        aria-label="Morph map read position"
        aria-valuemin={0}
        aria-valuemax={AXIS_SPAN}
        aria-valuenow={at ?? AXIS_SPAN / 2}
        aria-valuetext={positionText(code, at ?? AXIS_SPAN / 2)}
        onPointerMove={pointAt}
        onPointerLeave={() => setAt(null)}
        onKeyDown={step}
        onBlur={() => setAt(null)}
      >
        {lanes.map(([label, kind]) => (
          <React.Fragment key={label}>
            <span className="lane-label">
              {label}
              {perNote && kind === 'steps' && (
                <>
                  {' '}
                  <NoteIcon />
                </>
              )}
            </span>
            <div className="lane">
              <Lane map={map} kind={kind} gradient={gradient} />
              {at !== null && (
                <i className="cursor" style={{ left: pct(at) }} />
              )}
              {kind === 'steps' &&
                cuts.map((x) => (
                  <i
                    key={x}
                    className={`cut ${perNote ? 'per-note' : ''}`}
                    style={{ left: pct(x) }}
                  />
                ))}
            </div>
          </React.Fragment>
        ))}
        <span />
        <div className="morph-map-axis">
          {marks.map((x, s) => (
            <SceneLetter
              key={SCENES[s]}
              scene={s}
              className={`mark m${s}`}
              style={{ left: pct(x) }}
            />
          ))}
        </div>
      </div>
      <p className="morph-map-readout" aria-live="polite">
        {at === null
          ? 'For the PATCH knob, and for X, Y, Z in MORPH or PATCH+CV. Point at the map to read a spot.'
          : positionText(code, at)}
      </p>
    </div>
  )
}

export default MorphMapView
