import React, { useEffect, useRef, useState } from 'react'
import { useSnapshot } from 'valtio'
import { deepClone } from 'valtio/utils'
import { downloadBackup, restoreBackup } from './backup'
import { channelName, createPatch, state } from './context'
import { Browser } from './instrument-browser'
import { Stereo } from './stereo'
import { askName } from './utils/askName'

const NavBar = () => {
  const snap = useSnapshot(state)
  const handlePatchChange: React.ChangeEventHandler<HTMLSelectElement> = (
    ev,
  ) => {
    ev.preventDefault()
    state.pid = ev.target.value
  }

  const createPatchAction = () => {
    const name = askName('Patch name:')
    if (!name) {
      return
    }

    const patch = createPatch(name)

    state.patches[patch.id] = deepClone(patch)
    state.pid = patch.id
  }

  const renamePatchAction = () => {
    const name = askName('Patch name:', snap.patches[state.pid].name)
    if (!name) {
      return
    }
    state.patches[state.pid].name = name
  }

  return (
    <nav className="section-bar">
      <span>Patch</span>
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
        <button
          type="button"
          className="text"
          title="Export everything (every patch and the instrument library) to a .json backup"
          onClick={downloadBackup}
        >
          export
        </button>
        <button
          type="button"
          className="text"
          title="Import a .json backup: replaces every patch and the library"
          onClick={restoreBackup}
        >
          import
        </button>
        {/* the slot ≡ takes in the Instrument bar, so both rows line up */}
        <span className="slot" aria-hidden />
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
  // shift+click spans from the last plain or ctrl click, as in a spreadsheet
  const lastClickRef = useRef<ChannelRef | null>(null)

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
                      // a drag's start is where the next shift+click spans from
                      if (!isClick) lastClickRef.current = anchor
                      const here = { sid, cid } as ChannelRef

                      if (isClick && ev.shiftKey) {
                        // no click yet: span from the cell being edited
                        const from = lastClickRef.current ?? snap.selection[0]
                        const next: Map<string, ChannelRef> = isExtend
                          ? new Map(
                              snap.selection.map((s) => [
                                `${s.sid}:${s.cid}`,
                                s,
                              ]),
                            )
                          : new Map()
                        for (const s of getRange(from as ChannelRef, here))
                          next.set(`${s.sid}:${s.cid}`, s)
                        state.selection = Array.from(next.values())
                      } else if (isClick) {
                        lastClickRef.current = here
                        if (active && !isExtend) {
                          state.browserOn = true
                        } else if (active && snap.selection.length > 1) {
                          // ctrl+click on a selected cell takes it out; the last one stays
                          state.selection = state.selection.filter(
                            (s) => s.sid !== sid || s.cid !== cid,
                          )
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
