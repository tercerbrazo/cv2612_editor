import React from 'react'
import { useSnapshot } from 'valtio'
import { state } from './context'

// where a voice plays, by its routing bits; a click steps to the next
const STEPS = ['Muted', 'OUT 1', 'OUT 2', 'OUT 1 and 2']

// a voice's outputs, small beside its number
export const Stereo = ({ cid }: { cid: ChannelId }) => {
  const snap = useSnapshot(state)
  const routing = snap.patches[snap.pid].routing[cid]
  const next = ((routing + 1) % STEPS.length) as Routing
  return (
    <button
      type="button"
      className="stereo"
      aria-label={`voice ${cid + 1} output: ${STEPS[routing]}`}
      title={`Voice ${cid + 1}: ${STEPS[routing]}. Click for ${STEPS[next]}`}
      onClick={() => {
        state.patches[state.pid].routing[cid] = next
      }}
    >
      {routing === 0 ? (
        <span className="muted">muted</span>
      ) : (
        [1, 2].map((out) => (
          <span key={out} className={routing & out ? 'on' : undefined}>
            {out}
          </span>
        ))
      )}
    </button>
  )
}
