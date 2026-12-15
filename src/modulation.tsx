import React from 'react'
import { useSnapshot } from 'valtio'
import { bindAll, state, unbindAxis } from './context'
import Dropdown from './dropdown'

const AXES = [0, 1, 2] as const
const MODE_PARAMS = ['mmx', 'mmy', 'mmz'] as const satisfies SettingParam[]
// X/Y/Z: each axis's mode, and a button to bind parameters to it showing how many it drives
const Modulation = () => {
  const snap = useSnapshot(state)
  const learning = snap.bindingId
  return (
    <div className="modulation">
      <div className="four-cols">
        {AXES.map((i) => (
          <div className={`col axis ${'xyz'[i]}`} key={i}>
            <Dropdown id={MODE_PARAMS[i]} label={'XYZ'[i]} />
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
            <div className="bind-all">
              <button
                type="button"
                title={`Bind every parameter to ${'XYZ'[i]}`}
                onClick={() => bindAll(i)}
              >
                all
              </button>
              ·
              <button
                type="button"
                title={`Unbind everything ${'XYZ'[i]} drives`}
                onClick={() => unbindAxis(i)}
              >
                none
              </button>
            </div>
          </div>
        ))}
        {/* keeps X/Y/Z on the Global grid's first three columns */}
        <div className="col" />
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
