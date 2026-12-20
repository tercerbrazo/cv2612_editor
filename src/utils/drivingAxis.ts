import { BINDING_IDS } from './moduleIds.ts'
import { DRIVING_AXIS, RENDER_AXIS_W } from './playModes.gen.ts'

export type AxisMark = { axis?: BindingId; blocked: boolean }

// the axis the firmware lets drive binding bi in play mode pm; blocked: bound, but that mode mutes every axis it has
export const drivingAxis = (
  bindings: readonly (readonly number[])[],
  bi: number,
  pm: number,
): AxisMark => {
  const mask = BINDING_IDS.reduce<number>(
    (m, a) => (bindings[a].includes(bi) ? m | (1 << a) : m),
    0,
  )
  if (mask === 0) return { blocked: false }
  const driving = DRIVING_AXIS[pm]?.[mask]
  if (driving !== undefined && driving !== RENDER_AXIS_W)
    return { axis: driving as BindingId, blocked: false }
  const shown = DRIVING_AXIS.map((row) => row[mask]).find(
    (a) => a !== RENDER_AXIS_W,
  )
  return { axis: shown as BindingId, blocked: driving !== undefined }
}
