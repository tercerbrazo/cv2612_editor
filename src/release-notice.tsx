import React from 'react'
import { useFwTarget } from './fwTargetStore'
import { FW_VERSION_LATEST } from './utils/firmwareVersion.gen'
import { moduleBehind, releaseNoticeText } from './utils/releaseNotice'
import { readItem, STORAGE_KEY, writeItem } from './utils/storage'

// once per stable release, and only for a module this browser knows to be older: until updated or dismissed
export const ReleaseNotice = ({ toSystem }: { toSystem: () => void }) => {
  const [seen, setSeen] = React.useState(() =>
    readItem(STORAGE_KEY.fwReleaseSeen),
  )
  const has = moduleBehind(useFwTarget(), FW_VERSION_LATEST)
  if (seen === FW_VERSION_LATEST) return null
  if (has === null) return null
  const done = () => {
    writeItem(STORAGE_KEY.fwReleaseSeen, FW_VERSION_LATEST)
    setSeen(FW_VERSION_LATEST)
  }
  return (
    <div className="share-notice release-notice" role="status">
      <span>{releaseNoticeText(has, FW_VERSION_LATEST)}</span>{' '}
      <button
        type="button"
        className="card-action primary"
        onClick={() => {
          done()
          toSystem()
        }}
      >
        Update
      </button>{' '}
      <button type="button" className="card-action" onClick={done}>
        Dismiss
      </button>
    </div>
  )
}
