import React, { useState } from 'react'
import { useSnapshot } from 'valtio'
import { deepClone } from 'valtio/utils'
import { HoldButton, useStopHoldOnCellChange } from './audio/HoldButton'
import {
  addToLibrary,
  assignFromChannel,
  isChannelDirty,
  labelNextEdit,
  state,
} from './context'
import { carriesCell, dragFrom, Grip } from './grip'
import { Action } from './icons'
import { NameField } from './library-view'
import { TITLE } from './section-actions'
import { UserName } from './user-name'
import { lastSelected } from './utils/lastCell'
import { copyName, type Name } from './utils/names'
import { sameInstrument } from './utils/sameInstrument'

// the instrument being edited: which cell, its name, and the actions on it
const InstrumentBar = () => {
  const snap = useSnapshot(state)
  const { sid, cid } = lastSelected(snap.selection)
  const ch = snap.patches[snap.pid].scenes[sid].channels[cid]
  const origin = snap.library[ch.origin]

  const dirty = isChannelDirty(ch, snap.library)
  const [dropping, setDropping] = useState(false)
  // Save as: the name is a field until it is given, for the cell it was pressed on
  const at = `${snap.pid}:${sid}:${cid}`
  const [namingAt, setNamingAt] = useState<string | null>(null)
  const multiEdit = snap.selection.length !== 1
  useStopHoldOnCellChange()
  const cells = snap.selection.map(
    (c) => snap.patches[snap.pid].scenes[c.sid].channels[c.cid],
  )
  // several cells that all come from one instrument show it; a mix shows —
  const shared = cells.every((c) => c.origin === ch.origin) ? ch.origin : ''

  // a factory sound is never overwritten, only copied; with nothing changed a copy is the library's Duplicate
  const applies = {
    save: !multiEdit && !origin.system && dirty,
    revert: !multiEdit && dirty,
    saveAs: !multiEdit && dirty,
  }

  const naming = applies.saveAs && namingAt === at
  // warned while naming it, before it is added
  const same = naming
    ? Object.values(snap.library).find((e) => sameInstrument(ch, e.instrument))
    : undefined

  const saveAction = () => {
    const { origin: _, ...sound } = deepClone(
      state.patches[state.pid].scenes[sid].channels[cid],
    )
    labelNextEdit(`save ${state.library[ch.origin].name}`)
    state.library[ch.origin].instrument = sound
  }

  const restoreAction = () => {
    const index = ch.origin
    labelNextEdit('revert')
    state.patches[state.pid].scenes[sid].channels[cid] = {
      ...deepClone(state.library[index].instrument),
      origin: index,
    }
  }

  // the cell, its edits included, as a new instrument that it then plays
  const saveAs = (name: Name) => {
    const cell = state.patches[state.pid].scenes[sid].channels[cid]
    labelNextEdit(`save as ${name}`)
    cell.origin = addToLibrary(name, cell)
  }

  const libraryAction = () => {
    state.browserOn = true
  }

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
      <span>Instrument</span>
      {naming ? (
        <NameField
          from={copyName(
            Object.values(snap.library).map((e) => e.name),
            origin.name,
          )}
          onName={saveAs}
          onDone={() => setNamingAt(null)}
        />
      ) : (
        <strong className={`bar-name${dirty && !multiEdit ? ' edited' : ''}`}>
          {shared ? (
            <UserName name={origin.name} edited={dirty && !multiEdit} />
          ) : (
            '—'
          )}
        </strong>
      )}
      {same ? (
        <span className="cell-ref same-sound" role="status">
          Same sound as <UserName name={same.name} />
        </span>
      ) : (
        // the grid shows which cell it is; several are said, as an edit goes to all
        multiEdit && (
          <span className="cell-ref">{snap.selection.length} cells</span>
        )
      )}
      {!multiEdit && !naming && <Grip sid={sid} cid={cid} />}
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
          <Action
            icon="copy"
            label="save as…"
            title={TITLE.copyInstrument}
            disabled={!applies.saveAs}
            onClick={() => setNamingAt(at)}
          />
        </div>
        <div className="group">
          <Action icon="library" title={TITLE.browse} onClick={libraryAction} />
        </div>
      </div>
    </nav>
  )
}

export default InstrumentBar
