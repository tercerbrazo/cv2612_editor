import type { Snapshot } from 'valtio'
import { ChannelParamEnum, OperatorParamEnum } from '../enums.ts'
import { heardDetune } from './detune.ts'
import { OPERATOR_IDS } from './moduleIds.ts'

// the same sound: detune 7 (-0) equals 3
const opValue = (k: OperatorParamEnum, v: number) =>
  k === OperatorParamEnum.DET ? heardDetune(v) : v

function sameInstrument(
  a: Instrument | Snapshot<Instrument>,
  b: Instrument | Snapshot<Instrument>,
): boolean {
  const ch = Object.values(ChannelParamEnum).every((k) => a[k] === b[k])
  return (
    ch &&
    OPERATOR_IDS.every((o) =>
      Object.values(OperatorParamEnum).every(
        (k) => opValue(k, a.operators[o][k]) === opValue(k, b.operators[o][k]),
      ),
    )
  )
}

export { sameInstrument }
