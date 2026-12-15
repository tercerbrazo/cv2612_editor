import React from 'react'
import { useSnapshot } from 'valtio'
import { bindAll, state } from './context'
import Dropdown from './dropdown'
import { MenuDropdown } from './menu-dropdown'

const AXES = [0, 1, 2] as const
const MODE_PARAMS = ['mmx', 'mmy', 'mmz'] as const satisfies SettingParam[]
const BIND_ALL = [
  { label: 'Unbind all', value: -1 },
  { label: 'Bind all to X', value: 0 },
  { label: 'Bind all to Y', value: 1 },
  { label: 'Bind all to Z', value: 2 },
]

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
          </div>
        ))}
        <div className="col">
          <MenuDropdown
            title="Bind all"
            text="⋯"
            options={BIND_ALL}
            onSelect={(v) => (v < 0 ? bindAll() : bindAll(v))}
          />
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
