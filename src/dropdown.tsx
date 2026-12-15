import React from 'react'
import { updateParam, useParam } from './context'
import { getParamMeta, getParamOptions } from './utils/paramsHelpers'

type DropdownProps = {
  id: SettingParam
  // extra explanation, shown under the label in the tooltip
  hint?: string
}

const Dropdown = ({ id, hint }: DropdownProps) => {
  const { value, ccHint } = useParam(id, 0)
  const options = getParamOptions(id, value)
  const { title } = getParamMeta(id)

  const onChange = (ev: React.ChangeEvent<HTMLSelectElement>) => {
    ev.preventDefault()
    const val = parseInt(ev.target.value, 10)
    updateParam(id, 0, val)
  }

  return (
    <div className="dropdown" data-title={`${title} - ${ccHint}`} title={hint}>
      {/* biome-ignore lint/a11y/noLabelWithoutControl: caption beside its control, not a form label */}
      <label>{id}</label>
      <select onChange={onChange} value={value}>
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
