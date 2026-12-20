import React from 'react'
import type { AxisMark as Mark } from './utils/drivingAxis'

export const AxisMark = ({ axis, blocked }: Mark) => (
  <i
    className={`${axis !== undefined ? 'xyz'[axis] : ''} ${blocked ? 'blocked' : ''}`}
    title={
      blocked && axis !== undefined
        ? `${'XYZ'[axis]} doesn't drive this in the current play mode`
        : undefined
    }
  />
)
