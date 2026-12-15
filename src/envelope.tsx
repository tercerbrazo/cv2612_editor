import React, { useMemo } from 'react'
import { useParam } from './context'
import {
  ENVELOPE_BOX,
  type EnvelopeOperator,
  envelopePoints,
  releaseX,
} from './utils/envelopePoints'

export const EnvelopeView = ({
  values,
  mixed = false,
}: {
  values: EnvelopeOperator
  mixed?: boolean
}) => {
  const { ar, d1, sl, d2, rr, tl, rs } = values
  const points = useMemo(
    () => envelopePoints({ ar, d1, sl, d2, rr, tl, rs }),
    [ar, d1, sl, d2, rr, tl, rs],
  )
  const { width, height } = ENVELOPE_BOX

  return (
    <div className={`envelope ${mixed ? 'mixed' : ''}`}>
      <svg
        height={height}
        width={width}
        viewBox={`0 0 ${width} ${height}`}
        xmlns="http://www.w3.org/2000/svg"
      >
        <title>
          Envelope at C3: 3 s, key released at the dashed line, 0 to -60 dB
        </title>
        <line
          className="release"
          x1={releaseX}
          x2={releaseX}
          y1={0}
          y2={height}
          strokeWidth={1}
          strokeDasharray="4 4"
          opacity={0.5}
        />
        <polyline points={points} />
      </svg>
    </div>
  )
}

type EnvelopeProps = { op: OperatorId }
const Envelope = ({ op }: EnvelopeProps) => {
  const ar = useParam('ar', op)
  const d1 = useParam('d1', op)
  const sl = useParam('sl', op)
  const d2 = useParam('d2', op)
  const rr = useParam('rr', op)
  const tl = useParam('tl', op)
  const rs = useParam('rs', op)

  const values = {
    ar: ar.value,
    d1: d1.value,
    sl: sl.value,
    d2: d2.value,
    rr: rr.value,
    tl: tl.value,
    rs: rs.value,
  }

  const mixed =
    ar.mixed ||
    d1.mixed ||
    sl.mixed ||
    d2.mixed ||
    rr.mixed ||
    tl.mixed ||
    rs.mixed

  return <EnvelopeView values={values} mixed={mixed} />
}

export default Envelope
