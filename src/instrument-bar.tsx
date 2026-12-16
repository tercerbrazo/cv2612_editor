import React, { useState } from 'react'
import { useSnapshot } from 'valtio'
import { deepClone } from 'valtio/utils'
import { HoldButton, useStopHoldOnCellChange } from './audio/HoldButton'
import {
  addToLibrary,
  assignFromChannel,
  assignFromLibrary,
  channelName,
  isChannelDirty,
  renameInstrument,
  sceneLetter,
  state,
} from './context'
import { carriesCell, dragFrom, Grip } from './grip'
import { Action } from './icons'
import { exportInstrument, importInstruments } from './instrument-files'
import { TITLE } from './section-actions'
import { copyShareLink } from './share-notice'
import { askName } from './utils/askName'
import { lastSelected } from './utils/lastCell'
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
  useStopHoldOnCellChange()
  const cells = snap.selection.map(
    (c) => snap.patches[snap.pid].scenes[c.sid].channels[c.cid],
  )
  // several cells that all come from one instrument show it; a mix shows —
  const shared = cells.every((c) => c.origin === ch.origin) ? ch.origin : ''
  const libraryByName = Object.values(snap.library).sort((a, b) =>
    a.name.localeCompare(b.name),
  )

  // a factory sound is never overwritten, only copied
  const applies = {
    save: !multiEdit && !origin.system && dirty,
    saveAs: !multiEdit,
    revert: !multiEdit && dirty,
  }

  const duplicateAction = () => {
    const ch = state.patches[state.pid].scenes[sid].channels[cid]

    const taken = Object.values(state.library).map((e) => e.name)
    const name = askName(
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
    const name = askName('Instrument name:')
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

  const shareAction = () => {
    const { sid, cid } = lastSelected(state.selection)
    const cell = state.patches[state.pid].scenes[sid].channels[cid]
    copyShareLink(state.library[cell.origin].name, cell)
  }

  const browseAction = () => {
    state.browserOn = true
  }

  const where = multiEdit
    ? `${snap.selection.length} cells`
    : `scene ${sceneLetter(sid)} · voice ${cid + 1}`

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
        value={shared}
        onChange={(ev) => assignFromLibrary(ev.target.value)}
      >
        {!shared && <option value="">—</option>}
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
        <div className="group">
          <HoldButton hold="note" />
          <HoldButton hold="arpeggio" />
        </div>
        <div className="group">
          <Action
            icon="save"
            title={TITLE.save}
            disabled={!applies.save}
            onClick={saveAction}
          />
          <Action
            icon="revert"
            title={TITLE.revert}
            disabled={!applies.revert}
            onClick={restoreAction}
          />
        </div>
        <div className="group">
          <Action
            icon="rename"
            title={origin.system ? TITLE.renameFactory : TITLE.renameInstrument}
            disabled={multiEdit}
            onClick={renameAction}
          />
          <Action
            icon="copy"
            label="save as…"
            title={TITLE.copyInstrument}
            disabled={!applies.saveAs}
            onClick={duplicateAction}
          />
          <Action
            icon="create"
            label="new"
            title={TITLE.createInstrument}
            onClick={createAction}
          />
        </div>
        <div className="group">
          <Action
            icon="export"
            title={TITLE.exportInstrument}
            disabled={multiEdit}
            onClick={() =>
              exportInstrument(
                state.patches[state.pid].scenes[sid].channels[cid],
                channelName(ch, snap.library),
              )
            }
          />
          <Action
            icon="import"
            title={`Import instruments into the library: ${INSTRUMENT_FORMATS.map((f) => `.${f.ext} (${f.app})`).join(', ')}`}
            onClick={importInstruments}
          />
          <Action
            icon="link"
            label="share link"
            title={TITLE.shareInstrument}
            onClick={shareAction}
          />
        </div>
        <div className="group">
          <Action icon="browse" title={TITLE.browse} onClick={browseAction} />
        </div>
      </div>
    </nav>
  )
}

export default InstrumentBar
