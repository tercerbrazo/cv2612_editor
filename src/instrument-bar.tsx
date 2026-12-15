import React from 'react'
import { useSnapshot } from 'valtio'
import { deepClone } from 'valtio/utils'
import { PreviewButton } from './audio/PreviewButton'
import { addToLibrary, channelName, isChannelDirty, state } from './context'
import { hashInstrument } from './utils/hashing'
import { copyName } from './utils/shareLink'

// the instrument being edited: which cell, its name, and the actions on it
const InstrumentBar = () => {
  const snap = useSnapshot(state)
  const { sid, cid } = snap.selection[0]
  const ch = snap.patches[snap.pid].scenes[sid].channels[cid]
  const origin = snap.library[ch.origin]

  const dirty = isChannelDirty(ch, snap.library)
  const multiEdit = snap.selection.length !== 1

  // an action shows only when it applies; a factory sound is never overwritten, only copied
  const show = {
    save: !multiEdit && !origin.system && dirty,
    saveAs: !multiEdit,
    revert: !multiEdit && dirty,
  }

  const duplicateAction = () => {
    const ch = state.patches[state.pid].scenes[sid].channels[cid]

    const taken = Object.values(state.library).map((e) => e.name)
    const name = prompt(
      'Instrument name:',
      copyName(taken, snap.library[ch.origin].name),
    )
    if (!name) {
      return
    }

    const id = addToLibrary(name, ch)
    ch.origin = id
  }

  const createAction = () => {
    const name = prompt('Instrument name:')
    if (!name) {
      return
    }

    const id = addToLibrary(name)
    if (!multiEdit) {
      state.patches[state.pid].scenes[sid].channels[cid].origin = id
    }
  }

  const saveAction = () => {
    const copy = deepClone(state.patches[state.pid].scenes[sid].channels[cid])
    state.library[ch.origin].instrument = copy
    state.library[ch.origin].hash = hashInstrument(copy)
  }

  const restoreAction = () => {
    const index = ch.origin
    state.patches[state.pid].scenes[sid].channels[cid] = {
      ...deepClone(state.library[index].instrument),
      origin: index,
    }
  }

  const browseAction = () => {
    state.browserOn = true
  }

  const where = multiEdit
    ? `${snap.selection.length} cells`
    : `${'ABCD'[sid]}${cid + 1}`

  return (
    <nav className="section-bar">
      <span>Instrument:</span>
      <span className="cell-ref">{where}</span>
      <span className="instrument-name">
        {multiEdit ? '' : channelName(ch, snap.library)}
      </span>
      <div className="toolbar">
        <PreviewButton id="editing" instrument={ch} />
        {show.save && (
          <button
            type="button"
            className="text"
            title="Overwrite the library instrument with these edits"
            onClick={saveAction}
          >
            save
          </button>
        )}
        {show.saveAs && (
          <button
            type="button"
            className="text"
            title="Save these settings as a new library instrument"
            onClick={duplicateAction}
          >
            save as…
          </button>
        )}
        {show.revert && (
          <button
            type="button"
            className="text"
            title="Discard the edits: back to the library instrument"
            onClick={restoreAction}
          >
            revert
          </button>
        )}
        <button
          type="button"
          title="Create New Instrument"
          onClick={createAction}
        >
          ✚
        </button>
        <button type="button" title="Browse Instruments" onClick={browseAction}>
          ≡
        </button>
      </div>
    </nav>
  )
}

export default InstrumentBar
