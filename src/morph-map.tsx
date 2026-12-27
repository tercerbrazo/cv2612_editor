import React from 'react'
import { AXIS_SPAN, morphMap } from './utils/morphMap'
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
const H = 28
const TOP = 3
const y = (w: number) => TOP + (1 - w) * (H - TOP)
const pct = (x: number) => `${(x / AXIS_SPAN) * 100}%`

// The knob's travel for an options code: each scene's crossfade, its pure zone flat on top, and where structure switches
const MorphMapView = ({ code }: { code: number }) => {
  const { marks, shapes, cuts } = morphMap(code)
  const name = (f: Parameters<typeof fieldOf>[1]) =>
    valueNames(f)[fieldOf(code, f)]
  const keep = name('keep') === 'ON'
  const pure = name('zone') !== 'NONE'
  const perNote = keep || name('al_switch') === 'NEXT_NOTE'
  const mdf = name('mdf')
  const jumps =
    keep || mdf === 'JUMP_WITH_ALGORITHM'
      ? 'AL · RS · AM · MUL · DT · FB'
      : 'AL · RS · AM'
  return (
    <div className="morph-map">
      <div className="morph-map-plot">
        <svg
          viewBox={`0 0 ${AXIS_SPAN} ${H}`}
          preserveAspectRatio="none"
          aria-hidden="true"
        >
          <line className="base" x1={0} x2={AXIS_SPAN} y1={H} y2={H} />
          {shapes.map((pts, s) => {
            const top = pts.map(([x, w]) => `${x},${y(w)}`).join(' ')
            const x0 = pts[0][0]
            const x1 = pts[pts.length - 1][0]
            return (
              <g key={SCENES[s]} className={`scene s${s}`}>
                <polygon points={`${x0},${H} ${top} ${x1},${H}`} />
                <polyline points={top} />
              </g>
            )
          })}
          {cuts.map((x) => (
            <line
              key={x}
              className={`cut ${perNote ? 'per-note' : ''}`}
              x1={x}
              x2={x}
              y1={0}
              y2={H}
            />
          ))}
        </svg>
        {marks.map((x, s) => (
          <span
            key={SCENES[s]}
            className={`mark m${s}`}
            style={{ left: pct(x) }}
          >
            {SCENES[s]}
          </span>
        ))}
        {perNote &&
          cuts.map((x) => (
            <span key={x} className="note" style={{ left: pct(x) }}>
              <NoteIcon />
            </span>
          ))}
      </div>
      <ul className="morph-map-legend">
        {pure && (
          <li>
            <i className="sw pure" /> pure
          </li>
        )}
        <li>
          <i className="sw blend" /> blend
        </li>
        <li>
          <i className={`sw cut ${perNote ? 'per-note' : ''}`} /> {jumps}{' '}
          {perNote ? 'switch on the next note' : 'switch here'}
        </li>
        {mdf === 'OCTAVE_STEPS' && !keep && <li>MUL steps by octave</li>}
        {keep && (
          <li className="strong">
            <NoteIcon /> each note keeps its sound
            {name('velocity') === 'ON' && ', softer strikes start nearer A'}
          </li>
        )}
      </ul>
    </div>
  )
}

export default MorphMapView
