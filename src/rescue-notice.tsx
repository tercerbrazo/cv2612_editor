import React from 'react'
import { useSnapshot } from 'valtio'
import { downloadBlob } from './utils/download'
import { dropUnreadable, rescue } from './utils/rescue'

// shown while a save this editor could not load is kept aside, at boot or when this tab takes over
export const RescueNotice = () => {
  const { saves } = useSnapshot(rescue)
  if (!saves.length) return null
  const download = () => {
    for (const [i, raw] of saves.entries())
      downloadBlob(
        new Blob([raw], { type: 'application/json' }),
        `unreadable-editor-state${saves.length > 1 ? `-${i + 1}` : ''}.json`,
      )
  }
  return (
    <div className="share-notice error rescue-notice" role="alert">
      {saves.length > 1
        ? `${saves.length} saved editor states could not be loaded here, so the editor started fresh. They are kept: download them before dismissing.`
        : 'Your saved editor state could not be loaded here, so the editor started fresh. It is kept: download it before dismissing.'}{' '}
      <button type="button" onClick={download}>
        Download
      </button>{' '}
      <button type="button" onClick={dropUnreadable}>
        Dismiss
      </button>
    </div>
  )
}
