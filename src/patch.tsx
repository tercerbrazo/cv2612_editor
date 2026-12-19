import React, { useEffect, useRef, useState } from 'react'
import { useSnapshot } from 'valtio'
import { holdUi, stopHold } from './audio/hold'
import {
  ChannelName,
  copyCell,
  copySelected,
  fillScene,
  pasteSelected,
  sceneCells,
  sceneLetter,
  state,
  voiceCells,
} from './context'
import { hasMidiOutput, useMidiOutId } from './flasher/MidiOutputSelect'
import { carriesCell, dragFrom, Grip } from './grip'
import { Action } from './icons'
import { Browser } from './instrument-browser'
import { libraryUi } from './library-ui'
import MidiIO from './midi-io'
import { PatchLibrary } from './patch-library'
import { TITLE } from './section-actions'
import {
  cellLinkUrl,
  pasteEventLink,
  redoLast,
  say,
  shareUi,
  undoLast,
} from './share-notice'
import { Stereo } from './stereo'
import { ownsEditor } from './tab-owner'
import { followMessage, releaseMessage } from './utils/follow'
import { followUi, lastCell, lastSelected } from './utils/lastCell'
import { STORAGE_KEY, writeItem } from './utils/storage'

const playScene = (sid: number, rc: number) => {
  MidiIO.sendCC(...followMessage(sid, rc))
  followUi.sounding = sid
}

// every pick re-sends: the PATCH knob may have taken W since, and the editor can't see it
const retake = () => {
  if (followUi.live && hasMidiOutput())
    playScene(lastSelected(state.selection).sid, state.settings.rc)
}

// sends when Live, the Out or the receive channel change; the grid re-takes W on each pick
const LiveButton = () => {
  const snap = useSnapshot(state)
  const { live } = useSnapshot(followUi)
  const outId = useMidiOutId()
  const rc = snap.settings.rc
  // devices Live parked W on; one unplugged keeps W until it is back and hears the release
  const held = useRef(new Set<string>())
  const ports = MidiIO.getOutputs()
    .map((o) => o.id)
    .join()
  // biome-ignore lint/correctness/useExhaustiveDependencies: ports is the trigger: an unplugged device that held W is back
  useEffect(() => {
    for (const id of held.current)
      if ((!live || id !== outId) && MidiIO.sendCCTo(id, ...releaseMessage()))
        held.current.delete(id)
    if (!live || outId === null) {
      followUi.sounding = null
      return
    }
    playScene(lastSelected(state.selection).sid, rc)
    held.current.add(outId)
  }, [live, outId, rc, ports])
  return (
    <Action
      icon="live"
      label={LIVE_LABEL}
      title={outId !== null ? TITLE.live : TITLE.liveNoOut}
      disabled={outId === null}
      pressed={live}
      onClick={() => {
        writeItem(STORAGE_KEY.live, live ? '0' : '1')
        followUi.live = !live
        if (!live) say(TITLE.liveOn)
        else if (shareUi.text === TITLE.liveOn) say('')
      }}
    />
  )
}

const LIVE_LABEL = 'live'

// on every tab while Live holds W; it leads to the Live button, which switches it off
export const LiveBadge = ({ toEditor }: { toEditor: () => void }) => {
  const { live } = useSnapshot(followUi)
  const outId = useMidiOutId()
  if (!live || outId === null) return null
  return (
    <button
      type="button"
      className="live-badge"
      title={TITLE.liveBadge}
      onClick={() => {
        toEditor()
        requestAnimationFrame(() => {
          const b = document.querySelector<HTMLElement>(
            `nav.section-bar button[aria-label="${LIVE_LABEL}"]`,
          )
          b?.scrollIntoView({ block: 'center' })
          b?.focus()
        })
      }}
    >
      LIVE
    </button>
  )
}

const NavBar = () => {
  const snap = useSnapshot(state)
  const handlePatchChange: React.ChangeEventHandler<HTMLSelectElement> = (
    ev,
  ) => {
    ev.preventDefault()
    state.pid = ev.target.value
  }

  return (
    <nav className="section-bar">
      <span>Patch</span>
      <select aria-label="patch" onChange={handlePatchChange} value={snap.pid}>
        {Object.values(snap.patches).map((p) => (
          <option key={p.id} value={p.id}>
            {p.name}
          </option>
        ))}
      </select>
      <div className="toolbar">
        <div className="group">
          <LiveButton />
        </div>
        {/* in the Instrument bar's Library column, so both rows line up */}
        <div className="group">
          <button
            type="button"
            className="text library"
            aria-label="patch library"
            title={TITLE.patchLibrary}
            onClick={() => {
              libraryUi.patchOn = true
            }}
          >
            Library
          </button>
        </div>
      </div>
    </nav>
  )
}

// a field with its own text undo; a select has none, so Ctrl+Z there undoes the pick it made
const editsText = (t: EventTarget | null) =>
  t instanceof HTMLElement &&
  (t.isContentEditable ||
    t instanceof HTMLTextAreaElement ||
    (t instanceof HTMLInputElement &&
      !['range', 'checkbox', 'radio', 'button'].includes(t.type)))

// a field where Ctrl+C / Ctrl+V edit text; sliders and buttons leave the keys to the cells
const typesText = (t: EventTarget | null) =>
  editsText(t) || t instanceof HTMLSelectElement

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
  const { live, sounding } = useSnapshot(followUi)
  const out = useMidiOutId() !== null

  const [anchor, setAnchor] = useState<ChannelRef | null>(null)
  const [dropAt, setDropAt] = useState<string | null>(null)
  const didMoveRef = useRef(false)

  useEffect(() => {
    const handleUp = () => setAnchor(null)
    window.addEventListener('mouseup', handleUp)
    return () => window.removeEventListener('mouseup', handleUp)
  }, [])

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const key = e.key.toLowerCase()
      if (
        (e.ctrlKey || e.metaKey) &&
        !e.altKey &&
        (key === 'z' || key === 'y') &&
        !editsText(e.target)
      ) {
        e.preventDefault()
        if (key === 'y' || e.shiftKey) redoLast()
        else undoLast()
        return
      }
      if (typesText(e.target)) return
      if (e.key === 'Escape' && holdUi.playing) {
        stopHold()
        e.preventDefault()
        return
      }
      if (e.key === 'Escape' && state.selection.length > 1) {
        // back to one cell: the last one clicked, if it is still selected
        state.selection = [lastSelected(state.selection)]
        retake()
        e.preventDefault()
        return
      }
      if (!(e.ctrlKey || e.metaKey) || e.altKey || e.shiftKey) return
      if (key === 'c') {
        if (window.getSelection()?.toString()) return
        const copy = copySelected()
        if (!copy) return
        say(`Copied ${copy.name}`)
        try {
          cellLink = cellLinkUrl(`${window.location.origin}/`, copy.sound)
        } catch {
          cellLink = null // no link for it: the copy still pastes inside the editor
        }
        linkDue = cellLink !== null
        return // its copy event puts the link on the clipboard
      } else if (key === 'v') {
        // left to the browser: its paste event, next, carries the clipboard
        linkPasted = false
        setTimeout(() => {
          if (linkPasted || !ownsEditor()) return
          const n = pasteSelected()
          if (n) say(`Pasted into ${n === 1 ? 'the cell' : `${n} cells`}`)
        })
      }
    }
    // a link on the clipboard opens its card, unless it is the one this tab's Ctrl+C wrote
    let linkPasted = false
    let cellLink: string | null = null
    let linkDue = false
    const onCopy = (e: ClipboardEvent) => {
      if (!linkDue || cellLink === null || !e.clipboardData) return
      linkDue = false
      e.clipboardData.setData('text/plain', cellLink)
      e.preventDefault()
    }
    const onPaste = (e: ClipboardEvent) => {
      if (typesText(e.target) || !pasteEventLink(e, cellLink)) return
      linkPasted = true
      e.preventDefault()
    }
    document.addEventListener('keydown', onKey)
    document.addEventListener('paste', onPaste)
    document.addEventListener('copy', onCopy)
    return () => {
      document.removeEventListener('keydown', onKey)
      document.removeEventListener('paste', onPaste)
      document.removeEventListener('copy', onCopy)
    }
  }, [])

  // a scene row or a voice column; ctrl adds it to the selection
  const selectCells = (cells: ChannelRef[], add: boolean) => {
    const has = (s: ChannelRef) =>
      cells.some((c) => c.sid === s.sid && c.cid === s.cid)
    const keep = add ? state.selection.filter((s) => !has(s)) : []
    state.selection = [...keep, ...cells]
    lastCell.ref = cells[0]
  }

  return (
    <div className="instruments">
      <Browser />
      <PatchLibrary />
      <NavBar />
      <table className="instruments-matrix">
        <thead>
          <tr>
            <th></th>
            {snap.patches[snap.pid].scenes[0].channels.map((_ch, cid) => (
              <th
                // biome-ignore lint/suspicious/noArrayIndexKey: positional slot: the index is its identity
                key={cid}
                className={
                  snap.selection.some((s) => s.cid === cid) ? 'current' : ''
                }
              >
                <button
                  type="button"
                  className="voice"
                  title={TITLE.voice(cid + 1)}
                  onDoubleClick={(ev) => {
                    selectCells(voiceCells(cid), ev.ctrlKey || ev.metaKey)
                    retake()
                  }}
                >
                  {cid + 1}
                </button>
                <Stereo cid={cid as ChannelId} />
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {snap.patches[snap.pid].scenes.map((p, sid) => (
            <tr
              // biome-ignore lint/suspicious/noArrayIndexKey: positional slot: the index is its identity
              key={sid}
              className={
                snap.selection.some((s) => s.sid === sid) ? 'current' : ''
              }
            >
              <td
                className={`scene ${dropAt === `${sid}` ? 'drop' : ''}`}
                onDragOver={(ev) => {
                  if (!carriesCell(ev)) return
                  ev.preventDefault()
                  ev.dataTransfer.dropEffect = 'copy'
                  setDropAt(`${sid}`)
                }}
                onDragLeave={() => setDropAt(null)}
                onDrop={(ev) => {
                  setDropAt(null)
                  const from = dragFrom(ev)
                  if (!from) return
                  ev.preventDefault()
                  fillScene(from, sid)
                  state.selection = sceneCells(sid)
                  retake()
                }}
              >
                <button
                  type="button"
                  className={sounding === sid ? 'sounding' : ''}
                  aria-pressed={sounding === sid}
                  title={TITLE.scene(sceneLetter(sid), out, live)}
                  onClick={() => {
                    if (out && live) playScene(sid, snap.settings.rc)
                  }}
                  onDoubleClick={(ev) =>
                    selectCells(sceneCells(sid), ev.ctrlKey || ev.metaKey)
                  }
                >
                  {sceneLetter(sid)}
                </button>
              </td>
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
                      if (!copyCell(from, to)) return
                      state.selection = [to]
                      retake()
                    }}
                    onMouseEnter={(ev) => {
                      if (!anchor) return
                      const isExtend = ev.ctrlKey || ev.metaKey

                      // the drag start is the cell Live plays and shift spans from: sent once, at the first move
                      const first = !didMoveRef.current
                      if (first) lastCell.ref = anchor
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
                      if (first) retake()
                    }}
                    onMouseDown={(_ev) => {
                      setAnchor({ sid, cid } as ChannelRef)
                      didMoveRef.current = false
                    }}
                    onMouseUp={(ev) => {
                      if (!anchor) return
                      const isExtend = ev.ctrlKey || ev.metaKey

                      const isClick = !didMoveRef.current
                      const here = { sid, cid } as ChannelRef

                      if (isClick && ev.shiftKey) {
                        // no click yet: span from the cell being edited
                        const from = lastSelected(snap.selection)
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
                        lastCell.ref = here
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
                      if (isClick) retake()

                      setAnchor(null)
                    }}
                  >
                    <ChannelName ch={ch} lib={snap.library} />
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
