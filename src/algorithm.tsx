import React from 'react'
import { useParam } from './context'
import algorithmAscii from './utils/algorithmAscii'
import { CARRIER_OPS, OP_TO_DIGIT } from './utils/carriers'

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

const Algorithm = () => {
  const { value, mixed } = useParam('al', 0)
  return <AlgorithmView al={value} mixed={mixed} byOperator />
}

export default Algorithm
