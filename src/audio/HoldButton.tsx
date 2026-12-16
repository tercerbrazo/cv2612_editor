import React, { useEffect } from 'react'
import { subscribe, useSnapshot } from 'valtio'
import { state } from '../context'
import { Icon } from '../icons'
import { edited } from '../midi-in'
import { say } from '../share-notice'
import {
  HOLD_LABEL,
  HOLD_PATTERNS,
  type HoldPattern,
  holdUi,
  startHold,
  stopHold,
} from './hold'

const cellKey = () => JSON.stringify([state.pid, state.selection])

// keeps a pattern playing on the edited instrument, so every edit is heard as it happens
export function HoldButton() {
  const ui = useSnapshot(holdUi)
  useEffect(() => {
    let was = cellKey()
    const off = subscribe(state, () => {
      const now = cellKey()
      if (now !== was && holdUi.on) stopHold()
      was = now
    })
    return () => {
      off()
      stopHold()
    }
  }, [])
  const toggle = () =>
    ui.on
      ? stopHold()
      : startHold(edited, (e) => say(`Playing failed: ${e.message}`, true))
  return (
    <>
      <button
        type="button"
        className={`hold${ui.on ? ' playing' : ''}`}
        aria-label="hold"
        aria-pressed={ui.on}
        title={
          ui.on
            ? 'Stop the held pattern'
            : 'Hold: keep a pattern playing while you edit'
        }
        onClick={toggle}
      >
        <Icon name="hold" />
      </button>
      <select
        className="hold-pattern"
        aria-label="Held pattern"
        title="What Hold plays"
        value={ui.pattern}
        onChange={(ev) => {
          holdUi.pattern = ev.target.value as HoldPattern
          if (holdUi.on)
            startHold(edited, (e) => say(`Playing failed: ${e.message}`, true))
        }}
      >
        {(Object.keys(HOLD_PATTERNS) as HoldPattern[]).map((p) => (
          <option key={p} value={p}>
            {HOLD_LABEL[p]}
          </option>
        ))}
      </select>
    </>
  )
}
