import React, { useEffect, useRef, useState } from 'react'
import { useSnapshot } from 'valtio'
import { PreviewButton } from './audio/PreviewButton'
import {
  addToLibrary,
  applyScenePreset,
  assignFromChannel,
  assignFromLibrary,
  ChannelName,
  categoryOf,
  channelName,
  isChannelDirty,
  labelNextEdit,
  PRESETS,
  renameInstrument,
  sceneCells,
  sceneLetter,
  setSeqOneVoicePerStep,
  state,
} from './context'
import { usePopupEscape } from './escape'
import { Action } from './icons'
import {
  exportInstrument,
  exportInstrumentRecall,
  exportLibrary,
  importInstruments,
} from './instrument-files'
import { onLibraryKey, useFocusCurrentRow } from './library-keys'
import { libraryUi } from './library-ui'
import { edited, heard, heardEntry } from './midi-in'
import { Dialog } from './modal'
import { Piano } from './piano'
import { TITLE } from './section-actions'
import {
  copyCellLink,
  copyShareLink,
  openPastedLink,
  PASTE_LINK_HELP,
  ShareNotice,
  say,
  shareUi,
} from './share-notice'
import { UserName } from './user-name'
import { askName } from './utils/askName'
import {
  ALL_CATEGORIES,
  BROWSER_TABS,
  type BrowserTab,
  groupByCategory,
  presentCategories,
  toCategoryFilter,
} from './utils/categories'
import { lastSelected } from './utils/lastCell'
import { copyName } from './utils/names'
import { INSTRUMENT_FORMATS } from './utils/readInstrumentFile'
import { presetChannels } from './utils/scenePresets'
import { XButton } from './x-button'

// rows in as many columns as fit, filled top to bottom
export const grid = <T,>(
  items: readonly T[],
  entry: (item: T) => React.ReactNode,
) => <div className="library-cols">{items.map(entry)}</div>

const IMPORT_TITLE = `Import instruments into the library: ${INSTRUMENT_FORMATS.map((f) => `.${f.ext} (${f.app})`).join(', ')}`

// a copy under a new name; from a cell, its unsaved edits, and the cell then plays the copy
export const duplicateEntry = (id: string, cell: Channel | null) => {
  const taken = Object.values(state.library).map((e) => e.name)
  const name = askName(
    'Instrument name:',
    copyName(taken, state.library[id].name),
  )
  if (!name) return
  labelNextEdit(`save as ${name}`)
  const copy = addToLibrary(name, cell ?? state.library[id].instrument)
  if (cell) cell.origin = copy
}

// every selected cell plays this library instrument, unedited
const selectionHolds = (id: string) =>
  state.selection.every(({ sid, cid }) => {
    const cell = state.patches[state.pid].scenes[sid].channels[cid]
    return cell.origin === id && !isChannelDirty(cell, state.library)
  })

// a new Init instrument; one selected cell plays it
const createInstrument = () => {
  const name = askName('Instrument name:')
  if (!name) return
  labelNextEdit(`new instrument ${name}`)
  const id = addToLibrary(name)
  if (state.selection.length !== 1) return
  const { sid, cid } = lastSelected(state.selection)
  state.patches[state.pid].scenes[sid].channels[cid].origin = id
}

// a kit's ▶ plays its voices 1-6 in turn; a patch kit's, those of its scene A
export const kitVoices = (scene: string) =>
  presetChannels(PRESETS, scene, state.library)

export const presetEntry = (
  name: string,
  scene: string,
  onPick: () => void,
): React.ReactNode => (
  <nav className="instrument-entry" key={name}>
    {/* biome-ignore lint/a11y/useValidAnchor: link used as a button; its handler calls preventDefault */}
    <a
      href="#"
      onClick={(ev) => {
        ev.preventDefault()
        onPick()
      }}
    >
      {name}
    </a>
    <div className="toolbar">
      <PreviewButton id={`kit:${name}`} voices={kitVoices(scene)} />
    </div>
  </nav>
)

const ScenePresets = () => {
  const snap = useSnapshot(state)
  const list = useRef<HTMLDivElement>(null)
  useFocusCurrentRow(list)
  const letter = sceneLetter(lastSelected(snap.selection).sid)

  const pickScene = (name: string) => {
    const sid = applyScenePreset(name)
    state.selection = sceneCells(sid)
    say(
      `${name} is in scene ${sceneLetter(sid)} of ${state.patches[state.pid].name}`,
    )
    shareUi.offersUndo = true
  }

  return (
    <div className="instruments-list" data-ui="kits" ref={list}>
      <h4 className="library-section">
        Scene kits → voices 1–6 of scene {letter}
      </h4>
      {grid(PRESETS.scenes, (p) =>
        presetEntry(p.name, p.name, () => pickScene(p.name)),
      )}
    </div>
  )
}

const LibraryBrowser = ({ category }: { category: string }) => {
  const snap = useSnapshot(state)
  const ui = useSnapshot(shareUi)
  const list = useRef<HTMLDivElement>(null)
  useFocusCurrentRow(list)

  // a link-opened instrument lands in "Your instruments", below the fold: bring it into view
  // biome-ignore lint/correctness/useExhaustiveDependencies: ui.highlight is the trigger; the query reads its result in the DOM
  useEffect(() => {
    document
      .querySelector('#browser .instrument-entry.shared')
      ?.scrollIntoView({ block: 'nearest' })
  }, [ui.highlight])

  const entries = Object.values(snap.library).filter(
    (e) => category === ALL_CATEGORIES || categoryOf(e) === category,
  )
  const factory = entries.filter((e) => e.system)
  const yours = entries.filter((e) => !e.system)

  // the row of the last clicked cell's sound acts on that cell, unsaved edits included;
  // with several cells selected only its 🔗 does, as Ctrl+C
  const { sid, cid } = lastSelected(snap.selection)
  const cellOrigin = snap.patches[snap.pid].scenes[sid].channels[cid].origin
  const single = snap.selection.length === 1
  const editedCell = () => state.patches[state.pid].scenes[sid].channels[cid]

  const entry = (inst: (typeof entries)[number]) => {
    const current = inst.id === cellOrigin
    const inCell = current && single
    return (
      <nav
        className={`instrument-entry${current ? ' current' : ''}${inst.id === ui.highlight ? ' shared' : ''}`}
        key={inst.id}
      >
        {/* biome-ignore lint/a11y/useValidAnchor: link used as a button; its handler calls preventDefault */}
        <a
          href="#"
          data-name={inst.name}
          aria-current={current || undefined}
          onFocus={() => {
            libraryUi.heard = inst.id
          }}
          onClick={(ev) => {
            ev.preventDefault()
            // a double click's second click: the first one already applied
            if (ev.detail > 1) return
            assignFromLibrary(inst.id)
          }}
          onDoubleClick={() => {
            if (selectionHolds(inst.id)) state.browserOn = false
          }}
        >
          <UserName name={inst.name} />
        </a>
        <div className="toolbar">
          <PreviewButton id={inst.id} instrument={inst.instrument} />
          <div className="row-actions">
            <Action
              icon="rename"
              title={inst.system ? TITLE.renameFactory : TITLE.renameInstrument}
              onClick={() => {
                if (!inCell) return void renameInstrument(inst.id)
                const cell = editedCell()
                const id = renameInstrument(cell.origin, cell)
                if (id) cell.origin = id
              }}
            />
            <Action
              icon="copy"
              label="duplicate"
              title={TITLE.copyLibraryEntry}
              onClick={() => duplicateEntry(inst.id, null)}
            />
            <Action
              icon="export"
              title={inCell ? TITLE.exportInstrument : TITLE.exportLibraryEntry}
              onClick={() =>
                inCell
                  ? exportInstrument(
                      editedCell(),
                      channelName(editedCell(), state.library),
                    )
                  : exportInstrument(
                      state.library[inst.id].instrument,
                      inst.name,
                    )
              }
            />
            <Action
              icon="clip"
              label="daw clip"
              title={TITLE.recallInstrument}
              onClick={() =>
                inCell
                  ? exportInstrumentRecall(
                      editedCell(),
                      channelName(editedCell(), state.library),
                    )
                  : exportInstrumentRecall(
                      state.library[inst.id].instrument,
                      inst.name,
                    )
              }
            />
            <Action
              icon="link"
              label="share link"
              title={current ? TITLE.shareInstrument : TITLE.shareLibraryEntry}
              onClick={() =>
                current
                  ? copyCellLink(editedCell())
                  : copyShareLink(inst.name, state.library[inst.id].instrument)
              }
            />
          </div>
        </div>
      </nav>
    )
  }

  return (
    <div className="instruments-list" ref={list}>
      {category === ALL_CATEGORIES
        ? groupByCategory(factory, categoryOf).map((g) => (
            <React.Fragment key={g.category ?? ''}>
              {g.category && <h4 className="library-section">{g.category}</h4>}
              {grid(g.entries, entry)}
            </React.Fragment>
          ))
        : grid(factory, entry)}
      {yours.length > 0 && (
        <>
          <h4 className="library-section">Your instruments</h4>
          {grid(yours, entry)}
        </>
      )}
    </div>
  )
}

const PatchBrowser = () => {
  const snap = useSnapshot(state)

  return (
    <div className="patch-view">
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
                      assignFromChannel(sid, cid)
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
    </div>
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

export const Browser = () => {
  const snap = useSnapshot(state)
  useSnapshot(libraryUi).heard // the piano's name follows it

  const closeAction = () => {
    state.browserOn = false
  }
  const backToInstruments = () => {
    state.browserType = 'instruments'
  }
  // the browser first: Copy from Patch sits on top of it
  usePopupEscape(closeAction, snap.browserOn)
  usePopupEscape(
    backToInstruments,
    snap.browserOn && snap.browserType === 'patch',
  )

  if (!snap.browserOn) return null

  const categories = presentCategories(Object.values(snap.library), categoryOf)
  // a saved filter nothing is in any more shows everything
  const category = categories.includes(snap.browserCategory)
    ? snap.browserCategory
    : ALL_CATEGORIES

  return (
    <Dialog
      className="library-page"
      backdrop="modal page"
      label={BROWSER_TABS[snap.browserType]}
    >
      {/* biome-ignore lint/a11y/noStaticElementInteractions: keys of the rows and tabs inside */}
      <div id="browser" onKeyDown={onLibraryKey}>
        <nav className="library-head">
          <div className="browser-tabs" data-ui="browser-tabs">
            {(Object.keys(BROWSER_TABS) as BrowserTab[]).map((t) => (
              // biome-ignore lint/a11y/useValidAnchor: tab used as a button, like the view tabs
              <a
                href="#"
                key={t}
                data-tab={t}
                className={snap.browserType === t ? 'active' : ''}
                onClick={(ev) => {
                  ev.preventDefault()
                  state.browserType = t
                }}
              >
                {BROWSER_TABS[t]}
              </a>
            ))}
          </div>
          <XButton title="Close" large onClick={closeAction} />
        </nav>
        <nav className="library-tools">
          {snap.browserType === 'instruments' && (
            <label className="field">
              Category
              <select
                onChange={(ev) => {
                  state.browserCategory = toCategoryFilter(ev.target.value)
                }}
                value={category}
              >
                {categories.map((c) => (
                  <option key={c} value={c}>
                    {c}
                  </option>
                ))}
              </select>
            </label>
          )}
          <PasteLink />
          <div className="toolbar">
            {snap.browserType === 'kits' && (
              <Action
                icon="steps"
                label="set seq one voice per step"
                text="SEQ: one voice per step"
                title={TITLE.seqOneVoicePerStep}
                onClick={() => {
                  setSeqOneVoicePerStep()
                  say(
                    'SEQ set for the whole module: voice 1 on step 1 to voice 6 on step 6, 6 steps',
                  )
                }}
              />
            )}
            <Action
              icon="create"
              label="new"
              text="New"
              title={TITLE.createInstrument}
              onClick={createInstrument}
            />
            <Action
              icon="import"
              text="Import"
              title={IMPORT_TITLE}
              onClick={importInstruments}
            />
            <Action
              icon="export"
              label="export library"
              text="Export library"
              title={TITLE.exportLibrary}
              onClick={exportLibrary}
            />
          </div>
        </nav>
        <ShareNotice inBrowser />
        {snap.browserType === 'patch' ? (
          <PatchBrowser />
        ) : snap.browserType === 'kits' ? (
          <ScenePresets />
        ) : (
          <LibraryBrowser category={category} />
        )}
        <Piano
          name={heardEntry()?.name ?? channelName(edited(), state.library)}
          sound={heard}
        />
      </div>
    </Dialog>
  )
}
