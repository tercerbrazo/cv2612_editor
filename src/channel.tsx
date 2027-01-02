import React from 'react'
import { useSnapshot } from 'valtio'
import { AlgorithmPicker } from './algorithm'
import { state } from './context'
import Operator from './operator'
import Slider from './slider'
import { CARRIER_OPS, OPERATOR_DISPLAY_ORDER } from './utils/carriers'

const operatorsOrder = OPERATOR_DISPLAY_ORDER

const Channel = () => {
  const snap = useSnapshot(state)
  const patch = snap.patches[snap.pid]
  // carrier set for the selected algorithm (null if the selection mixes algos)
  const als = snap.selection.map((s) => patch.scenes[s.sid].channels[s.cid].al)
  const carriers = als.every((a) => a === als[0]) ? CARRIER_OPS[als[0]] : null
  return (
    <div className="channel">
      <div className="channel-strip">
        <div className="col">
          <Slider id="lfo" />
        </div>
        <div className="col">
          <Slider id="ams" />
          <Slider id="fms" />
        </div>
        <div className="col">
          <Slider id="fb" />
        </div>
        <AlgorithmPicker />
      </div>
      <div className="four-cols">
        {operatorsOrder.map((o) => (
          <div key={o} className="col">
            <Operator
              op={o}
              carrier={carriers ? carriers.includes(o) : undefined}
            />
          </div>
        ))}
      </div>
    </div>
  )
}

export default Channel
