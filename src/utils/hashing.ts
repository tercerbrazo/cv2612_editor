import type { Snapshot } from 'valtio'
import { ChannelParamEnum, OperatorParamEnum } from '../enums.ts'

function fnv1a(h: number, v: number): number {
  h ^= v
  h = Math.imul(h, 0x01000193)
  return h >>> 0
}

function hashInstrument(inst: Instrument | Snapshot<Instrument>): number {
  let h = 0x811c9dc5

  Object.values(ChannelParamEnum).forEach((key) => {
    h = fnv1a(h, inst[key])
  })

  for (let o = 0; o < 4; o++) {
    Object.values(OperatorParamEnum).forEach((key) => {
      h = fnv1a(h, inst.operators[o][key])
    })
  }

  return h >>> 0
}

function sameInstrument(
  a: Instrument | Snapshot<Instrument>,
  b: Instrument | Snapshot<Instrument>,
): boolean {
  const ch = Object.values(ChannelParamEnum).every((k) => a[k] === b[k])
  return (
    ch &&
    [0, 1, 2, 3].every((o) =>
      Object.values(OperatorParamEnum).every(
        (k) => a.operators[o][k] === b.operators[o][k],
      ),
    )
  )
}

export { hashInstrument, sameInstrument }
