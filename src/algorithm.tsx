import React, { useEffect, useRef, useState } from 'react'
import {
  toggleParamBinding,
  updateParam,
  useBinding,
  useParam,
} from './context'
import algorithmAscii from './utils/algorithmAscii'
import { CARRIER_OPS, OP_TO_DIGIT } from './utils/carriers'
import { getParamMeta } from './utils/paramsHelpers'

// each box's characters, by the digit inside it: the digit and its 8 neighbours
const boxDigits = (ascii: string): (string | undefined)[][] => {
  const rows = ascii.split('\n').map((l) => [...l])
  const owner = rows.map((r) => r.map((): string | undefined => undefined))
  rows.forEach((r, y) => {
    r.forEach((ch, x) => {
      if (!/[1-4]/.test(ch)) return
      for (let dy = -1; dy <= 1; dy++)
        for (let dx = -1; dx <= 1; dx++)
          if (owner[y + dy] && x + dx >= 0 && x + dx < owner[y + dy].length)
            owner[y + dy][x + dx] = ch
    })
  })
  return owner
}

// byOperator: each box in its operator's colour (the cards below); else carriers green, modulators grey
export const AlgorithmView = ({
  al,
  mixed = false,
  byOperator = false,
}: {
  al: number
  mixed?: boolean
  byOperator?: boolean
}) => {
  const ascii = algorithmAscii(al)
  if (mixed) return <pre className="algorithm mixed">{ascii}</pre>
  if (byOperator) {
    const owner = boxDigits(ascii)
    return (
      <pre className="algorithm by-op">
        {ascii.split('\n').map((line, y) => (
          // biome-ignore lint/suspicious/noArrayIndexKey: positional row: the index is its identity
          <React.Fragment key={y}>
            {y > 0 && '\n'}
            {[...line].map((ch, x) => {
              const d = owner[y][x]
              return d ? (
                // biome-ignore lint/suspicious/noArrayIndexKey: positional slot: the index is its identity
                <span key={x} className={`op${d}`}>
                  {ch}
                </span>
              ) : (
                ch
              )
            })}
          </React.Fragment>
        ))}
      </pre>
    )
  }
  const carrierDigits = new Set(
    (CARRIER_OPS[al] ?? []).map((op) => OP_TO_DIGIT[op]),
  )
  const isModDigit = (ch: string) => /[1-4]/.test(ch) && !carrierDigits.has(ch)
  return (
    <pre className="algorithm">
      {[...ascii].map((ch, i) =>
        isModDigit(ch) ? (
          // biome-ignore lint/suspicious/noArrayIndexKey: positional slot: the index is its identity
          <span key={i} className="algo-mod">
            {ch}
          </span>
        ) : (
          ch
        ),
      )}
    </pre>
  )
}

const ALGORITHMS = [0, 1, 2, 3, 4, 5, 6, 7]

// the al control: pick a diagram; in learn mode a click binds al to X/Y/Z instead, as a slider does
// al reads like the other dropdowns; it opens the eight diagrams to pick from
export const AlgorithmPicker = () => {
  const { value, mixed, ccHint } = useParam('al', 0)
  const { bindingIndex, boundTo, bindingId } = useBinding('al', 0)
  const learn = bindingIndex !== undefined && bindingId !== undefined
  const [open, setOpen] = useState(false)
  const box = useRef<HTMLDivElement>(null)
  const select = useRef<HTMLButtonElement>(null)
  useEffect(() => {
    if (!open) return
    const away = (ev: Event) => {
      if (
        ev instanceof KeyboardEvent
          ? ev.key === 'Escape'
          : !box.current?.contains(ev.target as Node)
      ) {
        setOpen(false)
        if (ev instanceof KeyboardEvent) select.current?.focus()
      }
    }
    addEventListener('pointerdown', away)
    addEventListener('keydown', away)
    return () => {
      removeEventListener('pointerdown', away)
      removeEventListener('keydown', away)
    }
  }, [open])
  const close = () => {
    setOpen(false)
    select.current?.focus()
  }
  const pick = (al: number) => {
    updateParam('al', 0, al)
    close()
  }
  return (
    <div className="algo-row" ref={box}>
      {/* biome-ignore lint/a11y/noLabelWithoutControl: caption beside its control, not a form label */}
      <label>
        al
        <i className={boundTo !== undefined ? 'xyz'[boundTo] : ''} />
      </label>
      <button
        type="button"
        ref={select}
        className={`algo-select ${learn ? 'learn' : ''}`}
        aria-haspopup="listbox"
        aria-expanded={open}
        data-title={`${getParamMeta('al').title} - ${ccHint}`}
        onClick={() => (learn ? toggleParamBinding('al', 0) : setOpen(!open))}
      >
        {mixed ? '—' : value}
      </button>
      {open && (
        <div className="algo-menu" role="listbox">
          {ALGORITHMS.map((al) => (
            <button
              type="button"
              key={al}
              role="option"
              className={!mixed && al === value ? 'active' : ''}
              aria-label={`algorithm ${al}`}
              aria-selected={!mixed && al === value}
              onClick={() => pick(al)}
            >
              <span className="n">{al}</span>
              <AlgorithmView al={al} />
            </button>
          ))}
        </div>
      )}
    </div>
  )
}

const Algorithm = () => {
  const { value, mixed } = useParam('al', 0)
  return <AlgorithmView al={value} mixed={mixed} byOperator />
}

export default Algorithm
