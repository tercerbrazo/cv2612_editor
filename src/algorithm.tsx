import React, { useId, useRef, useState } from 'react'
import { AxisMark } from './axis-mark'
import {
  toggleParamBinding,
  updateParam,
  useBinding,
  useParam,
} from './context'
import { usePopupEscape } from './escape'
import { useOutsidePress } from './use-outside-press'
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

// what the loop rises above its box: room for it over the top row
const LOOP_H = 7

// operator 1 feeds itself in every algorithm: out of its right side, over it, back in through the top
const FeedbackLoop = ({
  x,
  y,
  className,
}: {
  x: number
  y: number
  className: string
}) => {
  const right = x + 2 * HALF_W
  const top = y - 2 * HALF_H
  return (
    <g className={className}>
      <path
        d={`M${right} ${y - 3.5}H${right + 3.5}V${top - LOOP_H + 1}H${x}V${top - 3.5}`}
      />
      <path className="head" d={`M${x} ${top - 0.5}l-2.2 -3.5h4.4z`} />
    </g>
  )
}

// byOperator: each box in its operator's colour (the cards below); else carriers green, modulators grey.
// Drawn as SVG from the ASCII map: box glyphs in a <pre> come apart where the font lacks them (phones).
export const AlgorithmView = ({
  al,
  mixed = false,
  byOperator = false,
  fb,
}: {
  al: number
  mixed?: boolean
  byOperator?: boolean
  // the feedback level, where there is one to show: at 0 the loop is faint
  fb?: number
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
  const op1 = boxes.find((b) => b.d === '1')
  // the output: the one wire that runs off the end of its line
  const outRow = rows.findIndex(
    (r, y) => !owner[y][r.length - 1] && LINKS[r[r.length - 1]]?.includes('r'),
  )
  const outX = (ox + 2 * rows[outRow].length) * HALF_W
  const outY = (oy + 2 * outRow + 1) * HALF_H
  return (
    <svg
      className={`algorithm${mixed ? ' mixed' : ''}${byOperator ? ' by-op' : ''}`}
      viewBox={`0 ${-LOOP_H} ${COLS * 2 * HALF_W} ${ROWS * 2 * HALF_H + LOOP_H}`}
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
      <path className="head out" d={`M${outX + 3} ${outY}l-3.5 -2.2v4.4z`} />
      {op1 && (
        <FeedbackLoop
          x={op1.x * HALF_W}
          y={op1.y * HALF_H}
          className={fb === 0 ? 'algo-fb off' : 'algo-fb'}
        />
      )}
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

const GRID_COLS = 4

// al: the picked diagram, two columns wide; it opens the eight in a grid. In learn mode the click binds al instead.
// Listbox keys: arrows move in the grid, Enter or Space picks, Escape and Tab close
export const AlgorithmPicker = () => {
  const { value, mixed, ccHint } = useParam('al', 0)
  const fb = useParam('fb', 0)
  const { bindingIndex, mark, bindingId } = useBinding('al', 0)
  const learn = bindingIndex !== undefined && bindingId !== undefined
  const [open, setOpen] = useState(false)
  const button = useRef<HTMLButtonElement>(null)
  const grid = useRef<HTMLDivElement>(null)
  const id = useId()
  useOutsidePress(open, [grid, button], () => setOpen(false))
  const focusOption = (al: number) =>
    grid.current
      ?.querySelectorAll<HTMLElement>('[role="option"]')
      [al]?.focus({ preventScroll: true })
  const show = () => {
    setOpen(true)
    requestAnimationFrame(() => focusOption(value))
  }
  const close = () => {
    setOpen(false)
    button.current?.focus({ preventScroll: true })
  }
  usePopupEscape(close, open)
  const last = ALGORITHMS.length - 1
  return (
    <div
      className={`algo-strip ${learn ? 'learn' : ''}`}
      data-title={open ? undefined : `${getParamMeta('al').title} - ${ccHint}`}
    >
      {/* biome-ignore lint/a11y/noLabelWithoutControl: caption beside its control, not a form label */}
      <label>
        al
        <AxisMark {...mark} />
      </label>
      <button
        ref={button}
        type="button"
        className="algo-picked"
        aria-label={mixed ? 'algorithm: mixed' : `algorithm: ${value}`}
        aria-haspopup="listbox"
        aria-expanded={open}
        aria-controls={id}
        onClick={() => {
          if (learn) toggleParamBinding('al', 0)
          else if (open) setOpen(false)
          else show()
        }}
        onKeyDown={(e) => {
          if (learn || (e.key !== 'ArrowDown' && e.key !== 'ArrowUp')) return
          e.preventDefault()
          show()
        }}
      >
        <span className="n">{mixed ? '–' : value}</span>
        <AlgorithmView
          al={value}
          mixed={mixed}
          byOperator={!mixed}
          fb={fb.mixed ? undefined : fb.value}
        />
      </button>
      <div
        ref={grid}
        id={id}
        className="algo-grid"
        role="listbox"
        aria-label="algorithm"
        hidden={!open}
        onKeyDown={(e) => {
          const at = [
            ...e.currentTarget.querySelectorAll('[role="option"]'),
          ].indexOf(document.activeElement as HTMLElement)
          const to: Record<string, number> = {
            ArrowLeft: at - 1,
            ArrowRight: at + 1,
            ArrowUp: at - GRID_COLS,
            ArrowDown: at + GRID_COLS,
            Home: 0,
            End: last,
          }
          if (e.key === 'Tab') return setOpen(false)
          if (!(e.key in to)) return
          e.preventDefault()
          e.stopPropagation()
          if (to[e.key] >= 0 && to[e.key] <= last) focusOption(to[e.key])
        }}
      >
        {ALGORITHMS.map((al) => {
          const on = !mixed && al === value
          return (
            <button
              type="button"
              key={al}
              role="option"
              className={on ? 'active' : ''}
              aria-label={`algorithm ${al}`}
              aria-selected={on}
              onClick={() => {
                updateParam('al', 0, al)
                close()
              }}
            >
              <span className="n">{al}</span>
              <AlgorithmView al={al} byOperator={on} />
            </button>
          )
        })}
      </div>
    </div>
  )
}
