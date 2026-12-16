import React, { useEffect, useRef, useState } from 'react'
import { useSnapshot } from 'valtio'
import { deepClone } from 'valtio/utils'
import { channelName, copyCell, createPatch, state } from './context'
import { carriesCell, dragFrom, Grip } from './grip'
import { ExportIcon, ImportIcon } from './icons'
import { Browser } from './instrument-browser'
import { exportPatch, importPatch } from './patch-files'
import { GLYPH, TITLE } from './section-actions'
import { Stereo } from './stereo'
import { copyName } from './utils/shareLink'

const NavBar = () => {
  const snap = useSnapshot(state)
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

  const copyPatchAction = () => {
    const source = state.patches[state.pid]
    const taken = Object.values(state.patches).map((p) => p.name)
    const name = prompt('Patch name:', copyName(taken, source.name))
    if (!name) {
      return
    }
    const id = crypto.randomUUID()
    state.patches[id] = { ...deepClone(source), id, name }
    state.pid = id
  }

  const renamePatchAction = () => {
    const name = prompt('Patch name:', snap.patches[state.pid].name)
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
        <button
          type="button"
          aria-label="rename"
          title={TITLE.renamePatch}
          onClick={renamePatchAction}
        >
          {GLYPH.rename}
        </button>
        <button
          type="button"
          aria-label="duplicate"
          title={TITLE.copyPatch}
          onClick={copyPatchAction}
        >
          {GLYPH.copy}
        </button>
        <button
          type="button"
          aria-label="new"
          title={TITLE.createPatch}
          onClick={createPatchAction}
        >
          {GLYPH.create}
        </button>
        <button
          type="button"
          aria-label="export"
          title={TITLE.exportPatch}
          onClick={exportPatch}
        >
          <ExportIcon />
        </button>
        <button
          type="button"
          aria-label="import"
          title={TITLE.importPatch}
          onClick={importPatch}
        >
          <ImportIcon />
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
  const [dropAt, setDropAt] = useState<string | null>(null)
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
                    className={`cell ${active ? 'active' : ''} ${dropAt === `${sid}:${cid}` ? 'drop' : ''}`}
                    onDragOver={(ev) => {
                      if (!carriesCell(ev)) return
                      ev.preventDefault()
                      ev.dataTransfer.dropEffect = 'copy'
                      setDropAt(`${sid}:${cid}`)
                    }}
                    onDragLeave={() => setDropAt(null)}
                    onDrop={(ev) => {
                      setDropAt(null)
                      const from = dragFrom(ev)
                      if (!from) return
                      ev.preventDefault()
                      const to = { sid, cid } as ChannelRef
                      // the dropped-on cell becomes the one being edited
                      if (copyCell(from, to)) state.selection = [to]
                    }}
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
                    <Grip sid={sid as SceneId} cid={cid as ChannelId} />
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
