import React from 'react'
import { useSnapshot } from 'valtio'
import { syncMidi } from './context'
import { sendCut } from './midi-io'
import { cutHereText, cutThereText, SEND_SYNC } from './send-cut'
import { tabOwner } from './tab-owner'
import { removeItem, STORAGE_KEY } from './utils/storage'
import { XButton } from './x-button'

const forgetThere = () => {
  sendCut.there = null
  removeItem(STORAGE_KEY.sendCut)
}

// MIDI cut short by a take-over, in both tabs; only the owner can send it again, and only when asked
export const SendCutNotice = () => {
  const cut = useSnapshot(sendCut)
  const { owns } = useSnapshot(tabOwner)
  if (cut.there && owns)
    return (
      <div className="share-notice error send-cut-notice" role="alert">
        <span>{cutThereText(cut.there)}</span>
        <button
          type="button"
          className="card-action primary"
          onClick={() => {
            forgetThere()
            syncMidi()
          }}
        >
          {SEND_SYNC}
        </button>
        <XButton title="Dismiss" onClick={forgetThere} />
      </div>
    )
  if (cut.here)
    return (
      <div className="share-notice error send-cut-notice" role="alert">
        <span>{cutHereText(cut.here)}</span>
        <XButton
          title="Dismiss"
          onClick={() => {
            sendCut.here = null
          }}
        />
      </div>
    )
  return null
}
