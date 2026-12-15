import React from 'react'
import { useSnapshot } from 'valtio'
import { clearSequence, state, updateParam } from './context'

const Sequencer = () => {
  const snap = useSnapshot(state)

  const handleHeaderClick = (val: number) => {
    updateParam('stp', 0, val)
  }

  return (
    <div className="four-cols">
      <div className="col">
        <button type="button" className={`btn`} onClick={() => clearSequence()}>
          CLEAR SEQ
        </button>
      </div>
      <div className="tcol">
        <div className="seq">
          {snap.settings.sequence.map((voiceSteps, voiceIndex) => (
            // biome-ignore lint/suspicious/noArrayIndexKey: positional slot: the index is its identity
            <React.Fragment key={voiceIndex}>
              {voiceIndex === 0 && (
                <div className="seq-row">
                  <div className="seq-cell seq-header" />
                  {voiceSteps.map((_step, stepIndex) => (
                    // biome-ignore lint/a11y/noStaticElementInteractions lint/a11y/useKeyWithClickEvents: mouse-only control; keyboard access is its own change
                    <div
                      onClick={() => handleHeaderClick(stepIndex)}
                      // biome-ignore lint/suspicious/noArrayIndexKey: positional slot: the index is its identity
                      key={stepIndex}
                      className={`seq-cell seq-header ${
                        stepIndex <= snap.settings.stp ? 'active' : 'inactive'
                      }`}
                    >
                      {stepIndex + 1}
                    </div>
                  ))}
                </div>
              )}
              <div className="seq-row">
                <div className="seq-cell seq-header">{voiceIndex + 1}</div>
                {voiceSteps.map((stepValue, stepIndex) => {
                  return (
                    // biome-ignore lint/a11y/noStaticElementInteractions lint/a11y/useKeyWithClickEvents: mouse-only control; keyboard access is its own change
                    <div
                      className={`seq-cell ${stepValue ? 'step-on' : ''} ${
                        stepIndex <= snap.settings.stp ? 'active' : 'inactive'
                      }`}
                      // biome-ignore lint/suspicious/noArrayIndexKey: positional slot: the index is its identity
                      key={stepIndex}
                      onClick={() => {
                        state.settings.sequence[voiceIndex][stepIndex] ^= 0b01
                      }}
                    />
                  )
                })}
              </div>
            </React.Fragment>
          ))}
        </div>
      </div>
    </div>
  )
}

export default Sequencer
