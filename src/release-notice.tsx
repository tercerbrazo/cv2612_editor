import React from 'react'
import { FW_VERSION_LATEST } from './utils/firmwareVersion.gen'
import { releaseNoticeText } from './utils/releaseNotice'
import { readItem, STORAGE_KEY, writeItem } from './utils/storage'

// once per stable release: names it on opening the editor until updated or dismissed
export const ReleaseNotice = ({ toSystem }: { toSystem: () => void }) => {
  const [seen, setSeen] = React.useState(() =>
    readItem(STORAGE_KEY.fwReleaseSeen),
  )
  if (seen === FW_VERSION_LATEST) return null
  const done = () => {
    writeItem(STORAGE_KEY.fwReleaseSeen, FW_VERSION_LATEST)
    setSeen(FW_VERSION_LATEST)
  }
  return (
    <div className="share-notice release-notice" role="status">
      <span>{releaseNoticeText(FW_VERSION_LATEST)}</span>{' '}
      <button
        type="button"
        onClick={() => {
          done()
          toSystem()
        }}
      >
        Update
      </button>{' '}
      <button type="button" onClick={done}>
        Dismiss
      </button>
    </div>
  )
}
