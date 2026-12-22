import React from 'react'
import { updateParam, useParam } from './context'
import { useParamGate } from './fwTargetStore'
import { getParamMeta, getParamOptions } from './utils/paramsHelpers'

type DropdownProps = {
  id: SettingParam
  // extra explanation, shown under the label in the tooltip
  hint?: string
  // caption in place of the parameter's mnemonic
  label?: string
}

const Dropdown = ({ id, hint, label = id }: DropdownProps) => {
  const { value, ccHint } = useParam(id, 0)
  const options = getParamOptions(id, value)
  const { title } = getParamMeta(id)
  const locked = useParamGate(id)

  const onChange = (ev: React.ChangeEvent<HTMLSelectElement>) => {
    ev.preventDefault()
    const val = parseInt(ev.target.value, 10)
    updateParam(id, 0, val)
  }

  return (
    <div
      className={`dropdown ${locked ? 'fw-locked' : ''}`}
      data-title={locked ?? `${title} - ${ccHint}`}
      data-param={id}
      title={locked ? undefined : hint}
    >
      {/* biome-ignore lint/a11y/noLabelWithoutControl: caption beside its control, not a form label */}
      <label>{label}</label>
      <select
        onChange={onChange}
        value={value}
        disabled={!!locked}
        aria-disabled={!!locked}
      >
        {options.map((o) => (
          <option key={o.value} value={o.value}>
            {o.label}
          </option>
        ))}
      </select>
    </div>
  )
}

export default Dropdown
