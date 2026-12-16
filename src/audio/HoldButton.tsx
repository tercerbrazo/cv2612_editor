import React, { useEffect } from 'react'
import { subscribe, useSnapshot } from 'valtio'
import { state } from '../context'
import { Icon, type IconName } from '../icons'
import { edited } from '../midi-in'
import { say } from '../share-notice'
import { type Hold, holdUi, startHold, stopHold } from './hold'

const cellKey = () => JSON.stringify([state.pid, state.selection])

const LOOK: Record<Hold, { icon: IconName; title: string; stop: string }> = {
  note: {
    icon: 'play',
    title: 'Play: hold one note while you edit',
    stop: 'Stop the note',
  },
  arpeggio: {
    icon: 'hold',
    title: 'Loop an arpeggio while you edit',
    stop: 'Stop the arpeggio',
  },
}

// another cell stops whatever is held
export function useStopHoldOnCellChange() {
  useEffect(() => {
    let was = cellKey()
    const off = subscribe(state, () => {
      const now = cellKey()
      if (now !== was && holdUi.playing) stopHold()
      was = now
    })
    return () => {
      off()
      stopHold()
    }
  }, [])
}

// plays the edited instrument on the live engine until pressed again, so every edit is heard
export function HoldButton({ hold }: { hold: Hold }) {
  const on = useSnapshot(holdUi).playing === hold
  const look = LOOK[hold]
  return (
    <button
      type="button"
      className={`hold${on ? ' playing' : ''}`}
      aria-label={hold}
      aria-pressed={on}
      title={on ? look.stop : look.title}
      onClick={() =>
        on
          ? stopHold()
          : startHold(
              hold,
              edited,
              (e) => say(`Playing failed: ${e.message}`, true),
              () => state.settings.portamento,
            )
      }
    >
      <Icon name={on ? 'stop' : look.icon} />
    </button>
  )
}
