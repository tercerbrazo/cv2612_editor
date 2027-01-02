import React from 'react'
import { resetOperator } from './context'
import Envelope from './envelope'
import Slider from './slider'
import { OP_TO_DIGIT } from './utils/carriers'
import { XButton } from './x-button'

type OperatorProps = {
  op: OperatorId
  // AM is inert (no LFO, or channel AMS=0) — de-emphasise the per-op AM slider
  amInert?: boolean
  // true=carrier (TL is volume), false=modulator (TL is timbre), undefined=mixed selection
  carrier?: boolean
}
const Operator = ({ op, amInert = false, carrier }: OperatorProps) => {
  const digit = OP_TO_DIGIT[op]
  const tl = (
    <Slider
      id="tl"
      op={op}
      dataTitle={
        carrier === undefined
          ? undefined
          : carrier
            ? 'TL — carrier volume'
            : 'TL — modulator timbre'
      }
    />
  )
  const rates = (
    <>
      <Slider id="ar" op={op} />
      <Slider id="d1" op={op} />
      <Slider id="sl" op={op} />
      <Slider id="d2" op={op} />
      <Slider id="rr" op={op} />
    </>
  )
  return (
    <div className="operator">
      <div className="op-head">
        <span className={`op-badge op${digit}`}>{digit}</span>
        {carrier !== undefined && (
          <span
            className={carrier ? 'op-role carrier' : 'op-role'}
            title={
              carrier
                ? 'carrier: its TL is volume'
                : 'modulator: its TL is timbre, not volume'
            }
          >
            {carrier ? 'carrier' : 'mod'}
          </span>
        )}
        <XButton
          className="op-reset"
          title={`Reset operator ${digit} to Init`}
          onClick={() => resetOperator(op)}
        />
      </div>
      {/* grouped by spacing: pitch and level, the envelope, then rate scaling and AM */}
      <Slider id="mul" op={op} />
      <Slider id="det" op={op} />
      {tl}
      <Envelope op={op} shapeOnly />
      {rates}
      <div className="op-minor">
        <Slider id="rs" op={op} />
        <Slider id="am" op={op} inert={amInert} />
      </div>
    </div>
  )
}

export default Operator
