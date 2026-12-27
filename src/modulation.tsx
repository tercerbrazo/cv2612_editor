import React from 'react'
import { useSnapshot } from 'valtio'
import { bindAll, state, unbindAxis } from './context'
import Dropdown from './dropdown'
import { MOD_MODE_HINT, MORPH_MODE_HINT } from './utils/modModes'
import { BINDING_IDS } from './utils/moduleIds'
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
        <div className="col">
          <Dropdown id="mo" hint={MORPH_MODE_HINT} />
        </div>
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
