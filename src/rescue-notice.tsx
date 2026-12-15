import React, { useState } from 'react'
import { UNREADABLE_KEY } from './context'
import { downloadBlob } from './utils/download'

// shown while a save this editor could not load is waiting in localStorage
export const RescueNotice = () => {
  const [raw, setRaw] = useState(() => localStorage.getItem(UNREADABLE_KEY))
  if (raw === null) return null
  const dismiss = () => {
    localStorage.removeItem(UNREADABLE_KEY)
    setRaw(null)
  }
  return (
    <div className="share-notice error rescue-notice" role="alert">
      Your saved editor state could not be loaded here, so the editor started
      fresh. It is kept: download it before dismissing.{' '}
      <button
        onClick={() =>
          downloadBlob(
            new Blob([raw], { type: 'application/json' }),
            'unreadable-editor-state.json',
          )
        }
      >
        Download
      </button>{' '}
      <button onClick={dismiss}>Dismiss</button>
    </div>
  )
}
