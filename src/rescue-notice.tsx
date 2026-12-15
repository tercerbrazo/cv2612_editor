import React, { useState } from 'react'
import { downloadBlob } from './utils/download'
import { readItem, removeItem, STORAGE_KEY } from './utils/storage'

// shown while a save this editor could not load is waiting in localStorage
export const RescueNotice = () => {
  const [raw, setRaw] = useState(() =>
    readItem(STORAGE_KEY.lastStateUnreadable),
  )
  if (raw === null) return null
  const dismiss = () => {
    removeItem(STORAGE_KEY.lastStateUnreadable)
    setRaw(null)
  }
  return (
    <div className="share-notice error rescue-notice" role="alert">
      Your saved editor state could not be loaded here, so the editor started
      fresh. It is kept: download it before dismissing.{' '}
      <button
        type="button"
        onClick={() =>
          downloadBlob(
            new Blob([raw], { type: 'application/json' }),
            'unreadable-editor-state.json',
          )
        }
      >
        Download
      </button>{' '}
      <button type="button" onClick={dismiss}>
        Dismiss
      </button>
    </div>
  )
}
