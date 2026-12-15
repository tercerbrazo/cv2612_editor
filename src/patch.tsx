import React, { useEffect, useRef, useState } from 'react'
import { useSnapshot } from 'valtio'
import { deepClone } from 'valtio/utils'
import {
  addToLibrary,
  channelName,
  createPatch,
  isChannelDirty,
  state,
} from './context'
import { Browser } from './instrument-browser'
import { Stereo } from './stereo'
import { hashInstrument } from './utils/hashing'

const NavBar = () => {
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

  const handlePatchChange: React.ChangeEventHandler<HTMLSelectElement> = (
    ev,
  ) => {
    ev.preventDefault()
    state.pid = ev.target.value
  }

  const createPatchAction = () => {
    const name = prompt('Patch name:')
    if (!name) {
      return
    }

    const patch = createPatch(name)

    state.patches[patch.id] = deepClone(patch)
    state.pid = patch.id
  }

  const renamePatchAction = () => {
    const name = prompt('Patch name:', snap.patches[state.pid].name)
    if (!name) {
      return
    }
    state.patches[state.pid].name = name
  }

  return (
    <nav>
      <span>Patch:</span>
      <select onChange={handlePatchChange} value={snap.pid}>
        {Object.values(snap.patches).map((p) => (
          <option key={p.id} value={p.id}>
            {p.name}
          </option>
        ))}
      </select>
      <div className="toolbar">
        <button type="button" title="Rename Patch" onClick={renamePatchAction}>
          ✎
        </button>
        <button
          type="button"
          title="Create New Patch"
          onClick={createPatchAction}
        >
          ✚
        </button>

        <span> | </span>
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

function getRange(a: ChannelRef, b: ChannelRef) {
  const res: ChannelRef[] = []

  const r1 = Math.min(a.sid, b.sid)
  const r2 = Math.max(a.sid, b.sid)
  const c1 = Math.min(a.cid, b.cid)
  const c2 = Math.max(a.cid, b.cid)

  for (let sid = r1; sid <= r2; sid++) {
    for (let cid = c1; cid <= c2; cid++) {
      res.push({ sid, cid } as ChannelRef)
    }
  }

  return res
}

const Patch = () => {
  const snap = useSnapshot(state)

  const [anchor, setAnchor] = useState<ChannelRef | null>(null)
  const didMoveRef = useRef(false)

  useEffect(() => {
    const handleUp = () => setAnchor(null)
    window.addEventListener('mouseup', handleUp)
    return () => window.removeEventListener('mouseup', handleUp)
  }, [])

  return (
    <div className="instruments">
      <Browser />
      <NavBar />
      <table className="instruments-matrix">
        <thead>
          <tr>
            <th></th>
            {snap.patches[snap.pid].scenes[0].channels.map((_ch, cid) => (
              // biome-ignore lint/suspicious/noArrayIndexKey: positional slot: the index is its identity
              <th key={cid}>
                <span>{cid + 1}</span>
                <Stereo cid={cid as ChannelId} />
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {snap.patches[snap.pid].scenes.map((p, sid) => (
            // biome-ignore lint/suspicious/noArrayIndexKey: positional slot: the index is its identity
            <tr key={sid}>
              <td>{'ABCD'[sid]}</td>
              {p.channels.map((ch, cid) => {
                const active = snap.selection.some(
                  (s) => s.sid === sid && s.cid === cid,
                )

                return (
                  <td
                    // biome-ignore lint/suspicious/noArrayIndexKey: positional slot: the index is its identity
                    key={cid}
                    className={`cell ${active ? 'active' : ''}`}
                    onMouseEnter={(ev) => {
                      if (!anchor) return
                      const isExtend = ev.ctrlKey || ev.metaKey

                      didMoveRef.current = true

                      const range = getRange(anchor, {
                        sid,
                        cid,
                      } as ChannelRef)

                      const next: Map<string, ChannelRef> = isExtend
                        ? new Map(
                            snap.selection.map((s) => [`${s.sid}:${s.cid}`, s]),
                          )
                        : new Map()

                      for (const s of range) {
                        next.set(`${s.sid}:${s.cid}`, s)
                      }

                      state.selection = Array.from(next.values())
                    }}
                    onMouseDown={(_ev) => {
                      setAnchor({ sid, cid } as ChannelRef)
                      didMoveRef.current = false
                    }}
                    onMouseUp={(ev) => {
                      if (!anchor) return
                      const isExtend = ev.ctrlKey || ev.metaKey

                      const isClick = !didMoveRef.current

                      if (isClick) {
                        if (active) {
                          state.browserOn = true
                        } else {
                          // select single cell on click

                          const next: Map<string, ChannelRef> = isExtend
                            ? new Map(
                                snap.selection.map((s) => [
                                  `${s.sid}:${s.cid}`,
                                  s,
                                ]),
                              )
                            : new Map()

                          next.set(`${sid}:${cid}`, { sid, cid } as ChannelRef)

                          state.selection = Array.from(next.values())
                        }
                      }

                      setAnchor(null)
                    }}
                  >
                    {channelName(ch, snap.library)}
                  </td>
                )
              })}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  )
}

export default Patch
