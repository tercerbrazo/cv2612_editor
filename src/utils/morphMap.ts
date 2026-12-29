import {
  PLATEAU,
  RELEASE_CUT,
  RELEASE_MARK,
  SCENE_COLOURS,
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

// PATCH+CV's drawing: an example knob midway B-C, off every pure zone, and what a CV with the trimmer open sweeps
export const KNOB_REACH = 0.75
export const knobExample = (map: MorphMap) => {
  const at = (map.marks[1] + map.marks[2]) / 2
  const reach = KNOB_REACH * (map.marks[2] - map.marks[1])
  return {
    at,
    from: Math.max(0, at - reach),
    to: Math.min(AXIS_SPAN, at + reach),
  }
}

// scene s's LED colour as the editor paints it: the hue at full value (D, white at half on the LED, reads white)
export const sceneColour = (s: number): string => {
  const c = SCENE_COLOURS[s]
  const k = 255 / Math.max(...c)
  return `rgb(${c.map((v) => Math.round(v * k)).join(' ')})`
}

const SCENE_NAMES = 'ABCD'
const weightAt = (pts: [number, number][], x: number): number => {
  if (x <= pts[0][0]) return pts[0][1]
  for (let i = 1; i < pts.length; i++) {
    const [x0, w0] = pts[i - 1]
    const [x1, w1] = pts[i]
    if (x <= x1) return x1 === x0 ? w1 : w0 + ((w1 - w0) * (x - x0)) / (x1 - x0)
  }
  return pts[pts.length - 1][1]
}

// what plays with the knob at x: each scene's share of the levels (%), and the scene whose structure holds there
export const readAt = (map: MorphMap, x: number) => {
  const shares = map.shapes
    .map((pts, s) => [s, weightAt(pts, x)] as const)
    .filter(([, w]) => w > 0)
  const total = shares.reduce((a, [, w]) => a + w, 0)
  const levels = shares.map(
    ([s, w]) => [s, Math.round((100 * w) / total)] as [number, number],
  )
  return { levels, structure: map.cuts.filter((c) => x >= c).length }
}

// the readout under the map: one line saying what each parameter family does at x
export const positionText = (code: number, x: number): string => {
  const { levels, structure } = readAt(morphMap(code), x)
  const name = (f: Parameters<typeof fieldOf>[1]) =>
    valueNames(f)[fieldOf(code, f)]
  const keep = name('keep') === 'ON'
  const perNote = keep || name('al_switch') === 'NEXT_NOTE'
  const mdf = name('mdf')
  const scene = (s: number) => SCENE_NAMES[s]
  const lv =
    levels.length === 1 || levels[0][1] === 100
      ? `pure ${scene(levels[0][0])}`
      : levels.map(([s, p]) => `${p}% ${scene(s)}`).join(' + ')
  const from = `from ${scene(structure)}${perNote ? ' (on the next note)' : ''}`
  const mul =
    keep || mdf === 'JUMP_WITH_ALGORITHM'
      ? from
      : mdf === 'OCTAVE_STEPS'
        ? 'MUL in octave steps, DT/FB like the levels'
        : 'like the levels'
  return `Levels ${lv} · MUL/DT/FB ${mul} · AL/RS/AM ${from}${keep ? ' · each note keeps what it struck' : ''}`
}
