import React from 'react'
import { useParam } from './context'
import { Lane, SceneGradient, SceneLetter } from './morph-map'
import { MOD_MODE_NAMES } from './utils/modModes'
import { AXIS_SPAN, knobExample, morphMap } from './utils/morphMap'

const H = 12

const CAPTION: Record<(typeof MOD_MODE_NAMES)[number], string> = {
  'PATCH+CV': 'Moves the sound from where the PATCH knob is.',
  MORPH: 'Sweeps A to D on its own; the PATCH knob does not count.',
  OVERRIDE: 'Sets the bound values directly, from 0 to max.',
}

// What an axis mode does with the CV, drawn on the same scene axis as the morph map
const ModeDiagram = ({ id }: { id: SettingParam }) => {
  const mode = MOD_MODE_NAMES[useParam(id, 0).value] ?? 'PATCH+CV'
  const map = morphMap(useParam('mopt', 0).value)
  const gradient = `mode-fill-${React.useId().replace(/:/g, '')}`
  const knob = knobExample(map)
  const pct = (x: number) => `${(x / AXIS_SPAN) * 100}%`
  return (
    <div
      className={`mode-diagram ${mode === 'PATCH+CV' ? 'patch-cv' : mode.toLowerCase()}`}
    >
      <div className="plot">
        {mode === 'OVERRIDE' ? (
          <svg
            viewBox={`0 0 ${AXIS_SPAN} ${H}`}
            preserveAspectRatio="none"
            aria-hidden="true"
          >
            <polygon
              className="ramp"
              points={`0,${H} ${AXIS_SPAN},0 ${AXIS_SPAN},${H}`}
            />
          </svg>
        ) : (
          <>
            <SceneGradient id={gradient} map={map} />
            <Lane map={map} kind="glide" gradient={gradient} />
          </>
        )}
        {mode === 'PATCH+CV' && (
          <>
            <i
              className="cv-range"
              title="what the CV sweeps, as wide as the trimmer is open"
              style={{
                left: pct(knob.from),
                width: pct(knob.to - knob.from),
              }}
            />
            <i className="knob" style={{ left: pct(knob.at) }} />
          </>
        )}
      </div>
      <div className="ends">
        {mode === 'OVERRIDE' ? (
          <>
            <span>0</span>
            <span>max</span>
          </>
        ) : (
          <>
            <SceneLetter scene={0} />
            {mode === 'PATCH+CV' && (
              <span className="knob-label" style={{ left: pct(knob.at) }}>
                knob
              </span>
            )}
            <SceneLetter scene={map.marks.length - 1} />
          </>
        )}
      </div>
      <p className="caption">{CAPTION[mode]}</p>
    </div>
  )
}

export default ModeDiagram
