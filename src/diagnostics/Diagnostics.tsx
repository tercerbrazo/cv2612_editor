import React from 'react'
import Panel from '../flasher/Panel'
import TuningCheck from './TuningCheck'

// Each check measures the module and names a cause; a new one is a row here.
const CHECKS = [
  { id: 'tuning-check', title: 'Tuning check', Check: TuningCheck },
] as const

export default function Diagnostics() {
  return (
    <>
      {CHECKS.map(({ id, title, Check }) => (
        <Panel key={id} id={id} title={title}>
          <Check />
        </Panel>
      ))}
    </>
  )
}
