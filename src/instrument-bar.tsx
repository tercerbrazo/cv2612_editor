import React from 'react'
import { useSnapshot } from 'valtio'
import { deepClone } from 'valtio/utils'
import { PreviewButton } from './audio/PreviewButton'
import { addToLibrary, channelName, isChannelDirty, state } from './context'
import { hashInstrument } from './utils/hashing'

// the instrument being edited: which cell, its name, and the actions on it
const InstrumentBar = () => {
  const snap = useSnapshot(state)
  const { sid, cid } = snap.selection[0]
  const ch = snap.patches[snap.pid].scenes[sid].channels[cid]
  const origin = snap.library[ch.origin]

  const dirty = isChannelDirty(ch, snap.library)
  const multiEdit = snap.selection.length !== 1

  const capabilities = {
    save: !multiEdit && !origin.system && dirty,
    create: true,
    duplicate: !multiEdit,
    restore: !multiEdit && dirty,
  }

  const duplicateAction = () => {
    const ch = state.patches[state.pid].scenes[sid].channels[cid]

    const name = prompt('Instrument name:', snap.library[ch.origin].name)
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
        <button
          type="button"
          disabled={!capabilities.save}
          title="Save Instrument"
          onClick={saveAction}
        >
          ✔
        </button>
        <button
          type="button"
          disabled={!capabilities.duplicate}
          title="Save as New Instrument"
          onClick={duplicateAction}
        >
          ⧉
        </button>
        <button
          type="button"
          disabled={!capabilities.restore}
          title="Restore from Instrument"
          onClick={restoreAction}
        >
          ↺
        </button>
        <button
          type="button"
          disabled={!capabilities.create}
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
