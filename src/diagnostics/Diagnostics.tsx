import React from 'react'
import TuningCheck from './TuningCheck'

// Each check is a System panel that measures the module and names a cause; a new one is a row here.
const CHECKS = [['tuning-check', TuningCheck]] as const

export default function Diagnostics() {
  return (
    <>
      {CHECKS.map(([id, Check]) => (
        <Check key={id} />
      ))}
    </>
  )
}
