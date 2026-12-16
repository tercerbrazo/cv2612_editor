import type { Snapshot } from 'valtio'
import { ChannelParamEnum, OperatorParamEnum } from '../enums.ts'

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

export { sameInstrument }
