import React, { useState } from 'react'
import { useSnapshot } from 'valtio'
import { deepClone } from 'valtio/utils'
import { HoldButton, useStopHoldOnCellChange } from './audio/HoldButton'
import {
  assignFromChannel,
  assignFromLibrary,
  channelName,
  isChannelDirty,
  labelNextEdit,
  sceneLetter,
  state,
} from './context'
import { carriesCell, dragFrom, Grip } from './grip'
import { HelpLink } from './help-link'
import { Action } from './icons'
import { duplicateEntry } from './instrument-browser'
import { InstrumentOptions } from './instrument-options'
import { TITLE } from './section-actions'
import { lastSelected } from './utils/lastCell'

// the instrument being edited: which cell, its name, and the actions on it
const InstrumentBar = () => {
  const snap = useSnapshot(state)
  const { sid, cid } = lastSelected(snap.selection)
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

  // a factory sound is never overwritten, only copied
  const applies = {
    save: !multiEdit && !origin.system && dirty,
    revert: !multiEdit && dirty,
    saveAs: !multiEdit,
  }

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

  const saveAsAction = () =>
    duplicateEntry(
      ch.origin,
      state.patches[state.pid].scenes[sid].channels[cid],
    )

  const libraryAction = () => {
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
        <HelpLink topic="instrument" />
      </span>
      <select
        title="Load a library instrument into the selected cells"
        aria-label="instrument"
        value={shared}
        onChange={(ev) => assignFromLibrary(ev.target.value)}
      >
        {!shared && <option value="">—</option>}
        <InstrumentOptions
          entries={Object.values(snap.library)}
          nameOf={(e) =>
            e.id === ch.origin && !multiEdit
              ? channelName(ch, snap.library)
              : e.name
          }
        />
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
          <Action
            icon="copy"
            label="save as…"
            title={TITLE.copyInstrument}
            disabled={!applies.saveAs}
            onClick={saveAsAction}
          />
        </div>
        <div className="group">
          <button
            type="button"
            className="text library"
            aria-label="library"
            title={TITLE.browse}
            onClick={libraryAction}
          >
            Library
          </button>
        </div>
      </div>
    </nav>
  )
}

export default InstrumentBar
