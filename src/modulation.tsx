import React from 'react'
import { useSnapshot } from 'valtio'
import { applyBindingPreset, bindAll, state, unbindAxis } from './context'
import Dropdown from './dropdown'
import { useSinceGate } from './fwTargetStore'
import {
  BINDING_PRESETS,
  BINDING_PRESETS_SINCE,
  type BindingPreset,
} from './utils/bindingPresets'
import { MOD_MODE_HINT } from './utils/modModes'
import { BINDING_IDS } from './utils/moduleIds'
import { XButton } from './x-button'

const MODE_PARAMS = ['mmx', 'mmy', 'mmz'] as const satisfies SettingParam[]

const replaces = (p: BindingPreset) =>
  p.kit
    ? 'Replaces the bindings and modes of X, Y and Z'
    : `Replaces what ${Object.keys(p.axes).join(', ').toUpperCase()} drives and its mode`
const GROUPS = [
  ['X, Y and Z', true],
  ['One axis', false],
] as const

// pick a preset, then apply: one deliberate step, the same as binding by hand
const BindingPresets = () => {
  const [pick, setPick] = React.useState(0)
  const locked = useSinceGate(BINDING_PRESETS_SINCE)
  const preset = BINDING_PRESETS[pick]
  return (
    <div className="col axis preset">
      <div
        className={`dropdown ${locked ? 'fw-locked' : ''}`}
        data-title={locked ?? 'Binding presets'}
        title={locked ? undefined : preset.hint}
      >
        {/* biome-ignore lint/a11y/noLabelWithoutControl: empty, keeps the select under the X/Y/Z ones; the button names it */}
        <label />
        <select
          aria-label="Binding preset"
          value={pick}
          disabled={!!locked}
          onChange={(ev) => setPick(Number(ev.target.value))}
        >
          {GROUPS.map(([label, kit]) => (
            <optgroup key={label} label={label}>
              {BINDING_PRESETS.map((p, i) =>
                p.kit === kit ? (
                  <option key={p.name} value={i} title={p.hint}>
                    {p.name}
                  </option>
                ) : null,
              )}
            </optgroup>
          ))}
        </select>
      </div>
      <div className="bind-row">
        <button
          type="button"
          className="apply"
          disabled={!!locked}
          title={`${preset.name}: ${replaces(preset)}. SAVE STATE keeps it in the module.`}
          onClick={() => applyBindingPreset(preset)}
        >
          apply preset
        </button>
      </div>
    </div>
  )
}
// X/Y/Z: each axis's mode, and a button to bind parameters to it showing how many it drives
const Modulation = () => {
  const snap = useSnapshot(state)
  const learning = snap.bindingId
  return (
    <div className="modulation">
      <div className="four-cols">
        {BINDING_IDS.map((i) => (
          <div className={`col axis ${'xyz'[i]}`} key={i}>
            <Dropdown
              id={MODE_PARAMS[i]}
              label={'XYZ'[i]}
              hint={MOD_MODE_HINT}
            />
            <div className="bind-row">
              <a
                href="/"
                title={`Bind parameters to ${'XYZ'[i]}`}
                className={`bind ${learning === i ? 'active' : ''}`}
                onClick={(ev) => {
                  ev.preventDefault()
                  state.bindingId = learning === i ? undefined : i
                }}
              >
                {learning === i ? 'done' : 'bind'} · {snap.bindings[i].length}
              </a>
              <button
                type="button"
                className="all"
                title={`Bind every parameter to ${'XYZ'[i]}`}
                onClick={() => bindAll(i)}
              >
                all
              </button>
              <XButton
                title={`Unbind everything ${'XYZ'[i]} drives`}
                onClick={() => unbindAxis(i)}
              />
            </div>
          </div>
        ))}
        <BindingPresets />
      </div>
      {learning !== undefined && (
        <p className="learn-hint">
          Click parameters to bind or unbind them to {'XYZ'[learning]}, then
          click done.
        </p>
      )}
    </div>
  )
}

export default Modulation
