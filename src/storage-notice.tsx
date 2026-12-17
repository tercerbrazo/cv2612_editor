import React from 'react'
import { useSnapshot } from 'valtio'
import { downloadBackup } from './backup'
import { storageUi } from './utils/storage'

export const STORAGE_FAILED = 'Your changes are not being saved'

// shown while the browser refuses a write: what the editor holds now is lost on reload
export const StorageNotice = () => {
  const { failed } = useSnapshot(storageUi)
  const reasons = [...new Set(Object.values(failed))]
  if (!reasons.length) return null
  return (
    <div className="share-notice error storage-notice" role="alert">
      <span>{`${STORAGE_FAILED}: the browser refused to store them (${reasons.join('; ')}). Download a backup before reloading or closing this tab.`}</span>{' '}
      <button type="button" onClick={downloadBackup}>
        Download backup
      </button>
    </div>
  )
}
