import React from 'react'
import { useSnapshot } from 'valtio'
import { bindAll, state, unbindAxis, updateParam, useParam } from './context'
import Dropdown from './dropdown'
import { useParamGate } from './fwTargetStore'
import { langUi } from './lang-switch'
import { MOD_MODE_HINT } from './utils/modModes'
import { BINDING_IDS } from './utils/moduleIds'
import {
  fieldOf,
  fixedBy,
  MENU_TEXT,
  OPTION,
  OPTION_ROWS,
  PRESET_LABEL,
  presetOf,
  setByText,
  setField,
  valueLabel,
  valueNames,
} from './utils/morphOptions'
import { MORPH_PRESETS } from './utils/morphOptions.gen'
import { XButton } from './x-button'

const MODE_PARAMS = ['mmx', 'mmy', 'mmz'] as const satisfies SettingParam[]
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
        {/* keeps X/Y/Z on the Global grid's first three columns */}
        <div className="col" />
      </div>
      <MorphOptions />
      {learning !== undefined && (
        <p className="learn-hint">
          Click parameters to bind or unbind them to {'XYZ'[learning]}, then
          click done.
        </p>
      )}
    </div>
  )
}

// The morph options byte: a preset, or Custom; Advanced sets each option, greying a row another one fixes
const MorphOptions = () => {
  const { value, ccHint } = useParam('mopt', 0)
  const locked = useParamGate('mopt')
  const { lang } = useSnapshot(langUi)
  const preset = presetOf(value)
  const send = (code: number | undefined) => {
    if (code !== undefined && code !== value) updateParam('mopt', 0, code)
  }
  return (
    <div
      className={`morph-options ${locked ? 'fw-locked' : ''}`}
      data-param="mopt"
      data-title={locked ?? `Morph - ${ccHint}`}
    >
      <div className="dropdown" title={MENU_TEXT.structure[lang]}>
        {/* biome-ignore lint/a11y/noLabelWithoutControl: caption beside its control, not a form label */}
        <label>morph</label>
        <select
          aria-label={MENU_TEXT.preset[lang]}
          value={preset ?? 'custom'}
          disabled={!!locked}
          onChange={(ev) =>
            send(MORPH_PRESETS.find((p) => p.id === ev.target.value)?.code)
          }
        >
          {MORPH_PRESETS.map((p) => (
            <option key={p.id} value={p.id}>
              {PRESET_LABEL[p.id][lang]}
            </option>
          ))}
          {!preset && (
            <option value="custom" disabled>
              {MENU_TEXT.custom[lang]}
            </option>
          )}
        </select>
      </div>
      <details className="morph-advanced">
        <summary>{MENU_TEXT.advanced[lang]}</summary>
        <p className="morph-help">{MENU_TEXT.structure[lang]}</p>
        {OPTION_ROWS.map((f) => {
          const by = fixedBy(value, f)
          return (
            <div
              className={`morph-row ${by ? 'fw-locked' : ''}`}
              key={f}
              data-option={f}
            >
              {/* biome-ignore lint/a11y/noLabelWithoutControl: caption beside its control, not a form label */}
              <label>{OPTION[f].label[lang]}</label>
              <select
                aria-label={OPTION[f].label[lang]}
                value={fieldOf(value, f)}
                disabled={!!locked || !!by}
                onChange={(ev) =>
                  send(setField(value, f, parseInt(ev.target.value, 10)))
                }
              >
                {valueNames(f).map((name, v) => (
                  <option
                    key={name}
                    value={v}
                    disabled={setField(value, f, v) === undefined}
                  >
                    {valueLabel(f, v)[lang]}
                  </option>
                ))}
              </select>
              <small className="info">
                {(by ? setByText(by) : OPTION[f].help)[lang]}
              </small>
            </div>
          )
        })}
      </details>
    </div>
  )
}

export default Modulation
