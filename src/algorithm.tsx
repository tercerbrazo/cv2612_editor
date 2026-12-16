import React from 'react'
import {
  toggleParamBinding,
  updateParam,
  useBinding,
  useParam,
} from './context'
import {
  ALGORITHMS,
  algorithmCells,
  boxOwners,
  LINKS,
  STEP,
} from './utils/algorithmAscii'
import { CARRIER_OPS, OP_TO_DIGIT } from './utils/carriers'
import { getParamMeta } from './utils/paramsHelpers'

const HALF_W = 3
const HALF_H = 3.5
// one frame for all eight, so every diagram draws at the same scale
const COLS = Math.max(
  ...ALGORITHMS.flatMap((al) => algorithmCells(al).map((r) => r.length)),
)
const ROWS = Math.max(...ALGORITHMS.map((al) => algorithmCells(al).length))

// byOperator: each box in its operator's colour (the cards below); else carriers green, modulators grey.
// Drawn as SVG from the ASCII map: box glyphs in a <pre> come apart where the font lacks them (phones).
export const AlgorithmView = ({
  al,
  mixed = false,
  byOperator = false,
}: {
  al: number
  mixed?: boolean
  byOperator?: boolean
}) => {
  const rows = algorithmCells(al)
  const owner = boxOwners(rows)
  const carrierDigits = new Set(
    (CARRIER_OPS[al] ?? []).map((op) => OP_TO_DIGIT[op]),
  )
  const classOf = (d: string | undefined) => {
    if (mixed || !d) return undefined
    if (byOperator) return `op${d}`
    return carrierDigits.has(d) ? undefined : 'algo-mod'
  }
  // unit half-cell segments per colour class, on a grid where cell centres are odd
  const runs = new Map<string | undefined, { h: Set<string>; v: Set<string> }>()
  const boxes: { x: number; y: number; d: string }[] = []
  const ox = COLS - Math.max(...rows.map((r) => r.length))
  const oy = ROWS - rows.length
  rows.forEach((r, y) => {
    r.forEach((ch, x) => {
      const cx = ox + 2 * x + 1
      const cy = oy + 2 * y + 1
      if (/[1-4]/.test(ch)) boxes.push({ x: cx, y: cy, d: ch })
      const box = owner[y][x]
      const cls = classOf(box)
      const set = runs.get(cls) ?? { h: new Set(), v: new Set() }
      runs.set(cls, set)
      for (const e of LINKS[ch] ?? '') {
        const [dx, dy] = STEP[e]
        // a box's own outline is its rect; only the wires leaving it are drawn
        if (box && owner[y + dy]?.[x + dx] === box) continue
        if (dx) set.h.add(`${cy},${Math.min(cx, cx + dx)}`)
        else set.v.add(`${cx},${Math.min(cy, cy + dy)}`)
      }
    })
  })
  // joined into straight runs: per-cell strokes render as dashes at small sizes
  const join = (units: Set<string>, horizontal: boolean) => {
    const out: string[] = []
    for (const key of units) {
      const [line, at] = key.split(',').map(Number)
      if (units.has(`${line},${at - 1}`)) continue
      let end = at + 1
      while (units.has(`${line},${end}`)) end++
      out.push(
        horizontal
          ? `M${at * HALF_W} ${line * HALF_H}H${end * HALF_W}`
          : `M${line * HALF_W} ${at * HALF_H}V${end * HALF_H}`,
      )
    }
    return out.join('')
  }
  return (
    <svg
      className={`algorithm${mixed ? ' mixed' : ''}${byOperator ? ' by-op' : ''}`}
      viewBox={`0 0 ${COLS * 2 * HALF_W} ${ROWS * 2 * HALF_H}`}
      role="img"
      aria-label={`algorithm ${al}`}
    >
      {[...runs].map(([cls, { h, v }]) => (
        <path
          key={cls ?? 'carrier'}
          className={cls}
          d={join(h, true) + join(v, false)}
        />
      ))}
      {boxes.map(({ x, y, d }) => (
        <g key={d} className={classOf(d)}>
          <rect
            x={(x - 2) * HALF_W}
            y={(y - 2) * HALF_H}
            width={4 * HALF_W}
            height={4 * HALF_H}
          />
          <text x={x * HALF_W} y={y * HALF_H}>
            {d}
          </text>
        </g>
      ))}
    </svg>
  )
}

// al: the eight diagrams side by side, click one; in learn mode the click binds al to X/Y/Z instead
export const AlgorithmPicker = () => {
  const { value, mixed, ccHint } = useParam('al', 0)
  const { bindingIndex, boundTo, bindingId } = useBinding('al', 0)
  const learn = bindingIndex !== undefined && bindingId !== undefined
  return (
    <div
      className={`algo-strip ${learn ? 'learn' : ''}`}
      data-title={`${getParamMeta('al').title} - ${ccHint}`}
    >
      {/* biome-ignore lint/a11y/noLabelWithoutControl: caption beside its control, not a form label */}
      <label>
        al
        <i className={boundTo !== undefined ? 'xyz'[boundTo] : ''} />
      </label>
      {ALGORITHMS.map((al) => {
        const on = !mixed && al === value
        return (
          <button
            type="button"
            key={al}
            className={on ? 'active' : ''}
            aria-label={`algorithm ${al}`}
            aria-pressed={on}
            onClick={() =>
              learn ? toggleParamBinding('al', 0) : updateParam('al', 0, al)
            }
          >
            <span className="n">{al}</span>
            <AlgorithmView al={al} byOperator={on} />
          </button>
        )
      })}
    </div>
  )
}
