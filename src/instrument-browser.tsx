import React, { useEffect, useState } from 'react'
import { useSnapshot } from 'valtio'
import { PreviewButton } from './audio/PreviewButton'
import {
  assignFromChannel,
  assignFromLibrary,
  ChannelName,
  categoryOf,
  renameInstrument,
  sceneLetter,
  state,
} from './context'
import { usePopupEscape } from './escape'
import { Action } from './icons'
import { exportLibrary } from './instrument-files'
import { TITLE } from './section-actions'
import {
  copyShareLink,
  openPastedLink,
  PASTE_LINK_HELP,
  ShareNotice,
  shareUi,
} from './share-notice'
import { UserName } from './user-name'
import {
  ALL_CATEGORIES,
  CATEGORIES,
  toCategoryFilter,
} from './utils/categories'
import { XButton } from './x-button'

const LibraryBrowser = () => {
  const snap = useSnapshot(state)
  const ui = useSnapshot(shareUi)

  // a link-opened instrument lands in "Your instruments", below the fold: bring it into view
  // biome-ignore lint/correctness/useExhaustiveDependencies: ui.highlight is the trigger; the query reads its result in the DOM
  useEffect(() => {
    document
      .querySelector('#browser .instrument-entry.shared')
      ?.scrollIntoView({ block: 'nearest' })
  }, [ui.highlight])

  const entries = Object.values(snap.library).filter(
    (e) =>
      snap.browserCategory === ALL_CATEGORIES ||
      categoryOf(e) === snap.browserCategory,
  )
  const factory = entries.filter((e) => e.system)
  const yours = entries.filter((e) => !e.system)

  const entry = (inst: (typeof entries)[number]) => (
    <nav
      className={`instrument-entry${inst.id === ui.highlight ? ' shared' : ''}`}
      key={inst.id}
    >
      {/* biome-ignore lint/a11y/useValidAnchor: link used as a button; its handler calls preventDefault */}
      <a
        href="#"
        title={inst.name}
        onClick={(ev) => {
          ev.preventDefault()
          if (assignFromLibrary(inst.id)) state.browserOn = false
        }}
      >
        <UserName name={inst.name} />
      </a>
      <div className="toolbar">
        <Action
          icon="rename"
          title={inst.system ? TITLE.renameFactory : TITLE.renameInstrument}
          onClick={() => renameInstrument(inst.id)}
        />
        <PreviewButton id={inst.id} instrument={inst.instrument} />
        <Action
          icon="link"
          title={TITLE.shareLibraryEntry}
          onClick={() =>
            copyShareLink(inst.name, state.library[inst.id].instrument)
          }
        />
      </div>
    </nav>
  )

  const grid = (items: typeof entries) => {
    const cols = 4
    const perCol = Math.ceil(items.length / cols)
    return (
      <div className="four-cols">
        {Array.from({ length: cols }, (_, i) => (
          // biome-ignore lint/suspicious/noArrayIndexKey: positional slot: the index is its identity
          <div className="col" key={i}>
            {items.slice(i * perCol, (i + 1) * perCol).map(entry)}
          </div>
        ))}
      </div>
    )
  }

  return (
    <div className="instruments-list">
      {grid(factory)}
      {yours.length > 0 && (
        <>
          <h4 className="library-section">Your instruments</h4>
          {grid(yours)}
        </>
      )}
    </div>
  )
}

const PatchBrowser = () => {
  const snap = useSnapshot(state)

  return (
    <table className="instruments-matrix">
      <thead>
        <tr>
          <th></th>
          {snap.patches[snap.pid].scenes[0].channels.map((_ch, cid) => (
            // biome-ignore lint/suspicious/noArrayIndexKey: positional slot: the index is its identity
            <th key={cid}>
              <span>{cid + 1}</span>
            </th>
          ))}
        </tr>
      </thead>
      <tbody>
        {snap.patches[snap.pid].scenes.map((p, sid) => (
          // biome-ignore lint/suspicious/noArrayIndexKey: positional slot: the index is its identity
          <tr key={sid}>
            <td>{sceneLetter(sid)}</td>
            {p.channels.map((ch, cid) => {
              return (
                // biome-ignore lint/a11y/useKeyWithClickEvents: mouse-only control; keyboard access is its own change
                <td
                  // biome-ignore lint/suspicious/noArrayIndexKey: positional slot: the index is its identity
                  key={cid}
                  className={`cell`}
                  onClick={() => {
                    if (assignFromChannel(sid, cid)) state.browserOn = false
                  }}
                >
                  <ChannelName ch={ch} lib={snap.library} />
                </td>
              )
            })}
          </tr>
        ))}
      </tbody>
    </table>
  )
}

// what the address bar does with a shared link: its card opens, nothing is added yet
const PasteLink = () => {
  const [link, setLink] = useState('')
  return (
    <form
      className="paste-link"
      onSubmit={(ev) => {
        ev.preventDefault()
        if (openPastedLink(link)) setLink('')
      }}
    >
      <input
        type="text"
        aria-label="Shared link"
        title={PASTE_LINK_HELP}
        placeholder="Paste a link"
        value={link}
        onChange={(ev) => setLink(ev.target.value)}
      />
      <button type="submit" disabled={!link.trim()} title={PASTE_LINK_HELP}>
        Open
      </button>
    </form>
  )
}

const categories = [ALL_CATEGORIES, ...CATEGORIES]

export const Browser = () => {
  const snap = useSnapshot(state)

  const closeAction = () => {
    state.browserOn = false
  }
  const backToLibrary = () => {
    state.browserType = 'library'
  }
  // the browser first: Copy from Patch sits on top of it
  usePopupEscape(closeAction, snap.browserOn)
  usePopupEscape(backToLibrary, snap.browserOn && snap.browserType === 'patch')

  if (!snap.browserOn) return null

  return (
    <div className="modal">
      <div
        className="modal-content"
        role="dialog"
        aria-label={
          snap.browserType === 'library'
            ? 'Instrument library'
            : 'Copy from Patch'
        }
      >
        <div id="browser">
          <ShareNotice inBrowser />
          <nav>
            {snap.browserType === 'library' ? (
              <>
                <span>Category:</span>
                <select
                  onChange={(ev) => {
                    state.browserCategory = toCategoryFilter(ev.target.value)
                  }}
                  value={snap.browserCategory}
                >
                  {categories.map((c) => (
                    <option key={c} value={c}>
                      {c}
                    </option>
                  ))}
                </select>
                <button
                  type="button"
                  title="Patch Browser"
                  onClick={() => {
                    state.browserType = 'patch'
                  }}
                >
                  Copy from Patch
                </button>
                <PasteLink />
              </>
            ) : (
              <>
                <span>Copy from Patch</span>
                <button
                  type="button"
                  title="Library Browser"
                  onClick={backToLibrary}
                >
                  Pick from Library
                </button>
              </>
            )}

            <div className="toolbar">
              {snap.browserType === 'library' && (
                <Action
                  icon="export"
                  label="export library"
                  title={TITLE.exportLibrary}
                  onClick={exportLibrary}
                />
              )}
              <XButton title="Close" onClick={closeAction} />
            </div>
          </nav>
          <br />
          {snap.browserType === 'library' ? (
            <LibraryBrowser />
          ) : (
            <PatchBrowser />
          )}
        </div>
      </div>
    </div>
  )
}
