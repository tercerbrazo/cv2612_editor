import {
  PLATEAU,
  RELEASE_CUT,
  RELEASE_MARK,
  SCENE_CUT,
  SCENE_MARK,
} from './morphMap.gen.ts'
import { fieldOf, valueNames } from './morphOptions.ts'

const AXIS_LO = -128
const AXIS_HI = 127
export const AXIS_SPAN = AXIS_HI - AXIS_LO
// axis position -> 0..AXIS_SPAN, the drawing's x
export const axisX = (t: number): number => t - AXIS_LO

export type MorphMap = {
  marks: readonly number[]
  // each scene's weight along the axis: 1 on its pure zone, 0 at its neighbours' (x, weight); A and D hold to the ends
  shapes: [number, number][][]
  // where the structure switches scene
  cuts: readonly number[]
}

// the firmware's map for an options code: the classic sweep without a pure zone, the plateau map with one
export const morphMap = (code: number): MorphMap => {
  const zone = valueNames('zone')[fieldOf(code, 'zone')]
  const p =
    zone === 'WIDE' ? PLATEAU.WIDE : zone === 'NARROW' ? PLATEAU.NARROW : 0
  const marks = p ? SCENE_MARK : RELEASE_MARK
  const lo = (s: number) => Math.max(AXIS_LO, marks[s] - p)
  const hi = (s: number) => Math.min(AXIS_HI, marks[s] + p)
  const shapes = marks.map((_, s) => {
    const pts: [number, number][] = []
    if (s > 0) pts.push([axisX(hi(s - 1)), 0])
    pts.push([axisX(lo(s)), 1], [axisX(hi(s)), 1])
    if (s < marks.length - 1) pts.push([axisX(lo(s + 1)), 0])
    return pts
  })
  return {
    marks: marks.map(axisX),
    shapes,
    cuts: (p ? SCENE_CUT : RELEASE_CUT).map(axisX),
  }
}
