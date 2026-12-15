import React from 'react'
import { useSnapshot } from 'valtio'
import { deepClone } from 'valtio/utils'
import { PreviewButton } from './audio/PreviewButton'
import {
  addToLibrary,
  assignFromLibrary,
  channelName,
  isChannelDirty,
  state,
} from './context'
import { exportInstruments, importInstruments } from './instrument-files'
import { hashInstrument } from './utils/hashing'
import { INSTRUMENT_FORMATS } from './utils/readInstrumentFile'
import { copyName } from './utils/shareLink'

// the instrument being edited: which cell, its name, and the actions on it
const InstrumentBar = () => {
  const snap = useSnapshot(state)
  const { sid, cid } = snap.selection[0]
  const ch = snap.patches[snap.pid].scenes[sid].channels[cid]
  const origin = snap.library[ch.origin]

  const dirty = isChannelDirty(ch, snap.library)
  const multiEdit = snap.selection.length !== 1
  const libraryByName = Object.values(snap.library).sort((a, b) =>
    a.name.localeCompare(b.name),
  )

  // an action shows only when it applies; a factory sound is never overwritten, only copied
  const show = {
    save: !multiEdit && !origin.system && dirty,
    saveAs: !multiEdit,
    revert: !multiEdit && dirty,
    rename: !multiEdit && !origin.system,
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

  // one arrow key in the picker loads an instrument: unsaved edits are asked about first
  const loadFromLibrary = (id: string) => {
    const edited = state.selection.some((s) =>
      isChannelDirty(
        state.patches[state.pid].scenes[s.sid].channels[s.cid],
        state.library,
      ),
    )
    if (edited && !confirm('Discard the unsaved edits in the selected cells?'))
      return
    assignFromLibrary(id)
  }

  const renameAction = () => {
    const name = prompt('Instrument name:', origin.name)
    if (name) state.library[ch.origin].name = name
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
    : `scene ${'ABCD'[sid]} · voice ${cid + 1}`

  return (
    <nav className="section-bar">
      <span>Instrument</span>
      <select
        title="Load a library instrument into the selected cells"
        aria-label="instrument"
        value={multiEdit ? '' : ch.origin}
        onChange={(ev) => loadFromLibrary(ev.target.value)}
      >
        {multiEdit && <option value="">—</option>}
        {libraryByName.map((e) => (
          <option key={e.id} value={e.id}>
            {e.id === ch.origin && !multiEdit
              ? channelName(ch, snap.library)
              : e.name}
          </option>
        ))}
      </select>
      <span className="cell-ref">{where}</span>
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
            aria-label="save as…"
            title="Save as: these settings as a new library instrument"
            onClick={duplicateAction}
          >
            💾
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
          disabled={!show.rename}
          aria-label="rename"
          title={
            show.rename
              ? 'Rename the library instrument'
              : 'Factory instruments keep their names'
          }
          onClick={renameAction}
        >
          ✎
        </button>
        <button
          type="button"
          title="Create New Instrument"
          onClick={createAction}
        >
          ✚
        </button>
        <button
          type="button"
          className="text"
          title="Export the instrument library as .dmp files (DefleMask-compatible zip)"
          onClick={exportInstruments}
        >
          export
        </button>
        <button
          type="button"
          className="text"
          title={`Import instruments into the library: ${INSTRUMENT_FORMATS.map((f) => `.${f.ext} (${f.app})`).join(', ')}`}
          onClick={importInstruments}
        >
          import
        </button>
        <button type="button" title="Browse Instruments" onClick={browseAction}>
          ≡
        </button>
      </div>
    </nav>
  )
}

export default InstrumentBar
