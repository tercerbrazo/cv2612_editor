import React, { useState } from 'react'
import { useSnapshot } from 'valtio'
import { deepClone } from 'valtio/utils'
import { PreviewButton } from './audio/PreviewButton'
import {
  addToLibrary,
  assignFromChannel,
  assignFromLibrary,
  channelName,
  isChannelDirty,
  renameInstrument,
  state,
} from './context'
import { carriesCell, dragFrom, Grip } from './grip'
import { ExportIcon, ImportIcon, RevertIcon } from './icons'
import { exportInstrument, importInstruments } from './instrument-files'
import { GLYPH, TITLE } from './section-actions'
import { INSTRUMENT_FORMATS } from './utils/readInstrumentFile'
import { copyName } from './utils/shareLink'

// the instrument being edited: which cell, its name, and the actions on it
const InstrumentBar = () => {
  const snap = useSnapshot(state)
  const { sid, cid } = snap.selection[0]
  const ch = snap.patches[snap.pid].scenes[sid].channels[cid]
  const origin = snap.library[ch.origin]

  const dirty = isChannelDirty(ch, snap.library)
  const [dropping, setDropping] = useState(false)
  const multiEdit = snap.selection.length !== 1
  const libraryByName = Object.values(snap.library).sort((a, b) =>
    a.name.localeCompare(b.name),
  )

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
    const { origin: _, ...sound } = deepClone(
      state.patches[state.pid].scenes[sid].channels[cid],
    )
    state.library[ch.origin].instrument = sound
  }

  const renameAction = () => {
    const cell = state.patches[state.pid].scenes[sid].channels[cid]
    const id = renameInstrument(cell.origin, cell)
    if (id) cell.origin = id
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
    <nav
      className={`section-bar ${dropping ? 'drop' : ''}`}
      onDragOver={(ev) => {
        if (!carriesCell(ev)) return
        ev.preventDefault()
        ev.dataTransfer.dropEffect = 'copy'
        setDropping(true)
      }}
      onDragLeave={() => setDropping(false)}
      onDrop={(ev) => {
        setDropping(false)
        const from = dragFrom(ev)
        if (!from) return
        ev.preventDefault()
        assignFromChannel(from.sid, from.cid)
      }}
    >
      <span>
        Instrument
        {!multiEdit && <Grip sid={sid} cid={cid} />}
      </span>
      <select
        title="Load a library instrument into the selected cells"
        aria-label="instrument"
        value={multiEdit ? '' : ch.origin}
        onChange={(ev) => assignFromLibrary(ev.target.value)}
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
        {show.revert && (
          <button
            type="button"
            aria-label="revert"
            title={TITLE.revert}
            onClick={restoreAction}
          >
            <RevertIcon />
          </button>
        )}
        <button
          type="button"
          disabled={multiEdit}
          aria-label="rename"
          title={origin.system ? TITLE.renameFactory : TITLE.renameInstrument}
          onClick={renameAction}
        >
          {GLYPH.rename}
        </button>
        {show.saveAs && (
          <button
            type="button"
            aria-label="save as…"
            title={TITLE.copyInstrument}
            onClick={duplicateAction}
          >
            {GLYPH.copy}
          </button>
        )}
        <button
          type="button"
          aria-label="new"
          title={TITLE.createInstrument}
          onClick={createAction}
        >
          {GLYPH.create}
        </button>
        <button
          type="button"
          aria-label="export"
          disabled={multiEdit}
          title={TITLE.exportInstrument}
          onClick={() =>
            exportInstrument(
              state.patches[state.pid].scenes[sid].channels[cid],
              channelName(ch, snap.library),
            )
          }
        >
          <ExportIcon />
        </button>
        <button
          type="button"
          aria-label="import"
          title={`Import instruments into the library: ${INSTRUMENT_FORMATS.map((f) => `.${f.ext} (${f.app})`).join(', ')}`}
          onClick={importInstruments}
        >
          <ImportIcon />
        </button>
        <button type="button" title={TITLE.browse} onClick={browseAction}>
          {GLYPH.browse}
        </button>
      </div>
    </nav>
  )
}

export default InstrumentBar
