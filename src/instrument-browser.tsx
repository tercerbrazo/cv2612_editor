import React, { useEffect } from 'react'
import { useSnapshot } from 'valtio'
import { AlgorithmView } from './algorithm'
import { PreviewButton } from './audio/PreviewButton'
import {
  addToLibrary,
  applyScenePreset,
  assignFromChannel,
  assignFromLibrary,
  categoryOf,
  channelName,
  isChannelDirty,
  labelNextEdit,
  PRESETS,
  renameFrom,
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
import { onLibraryKey } from './library-keys'
import { libraryUi } from './library-ui'
import {
  ForgetPicks,
  LibraryList,
  PanelSection,
  PickedItem,
  usePicked,
} from './library-view'
import { heard } from './midi-in'
import { Dialog } from './modal'
import { Piano } from './piano'
import { TITLE } from './section-actions'
import { copyCellLink, copyShareLink, say, shareUi } from './share-notice'
import { askName } from './utils/askName'
import {
  BROWSER_TABS,
  type BrowserTab,
  type Category,
  categoryClass,
  presentCategories,
} from './utils/categories'
import { lastSelected } from './utils/lastCell'
import { copyName } from './utils/names'
import { INIT_INSTRUMENT_ID } from './utils/persist'
import { INSTRUMENT_FORMATS } from './utils/readInstrumentFile'
import { presetChannels } from './utils/scenePresets'
import { XButton } from './x-button'

const IMPORT_TITLE = `Import instruments into the library: ${INSTRUMENT_FORMATS.map((f) => `.${f.ext} (${f.app})`).join(', ')}`

// a copy of a library entry under a new name
const duplicateEntry = (id: string) => {
  const taken = Object.values(state.library).map((e) => e.name)
  const name = askName(
    'Instrument name:',
    copyName(taken, state.library[id].name),
  )
  if (!name) return
  labelNextEdit(`save as ${name}`)
  return addToLibrary(name, state.library[id].instrument)
}

const pick = (id: string | undefined) => {
  if (!id) return
  libraryUi.picked.instruments = id
  // what was just picked or made is never filtered out
  const category = categoryOf(state.library[id])
  if (!category || !state.browserCategory.includes(category))
    state.browserCategory = []
}

// a kit's ▶ plays its voices 1-6 in turn; a patch kit's, those of its scene A
export const kitVoices = (scene: string) =>
  presetChannels(PRESETS, scene, state.library)

const KitsView = () => {
  const snap = useSnapshot(state)
  const letter = sceneLetter(lastSelected(snap.selection).sid)
  const names = PRESETS.scenes.map((p) => p.name)
  const picked = usePicked('kits', names)
  const kit = PRESETS.scenes.find((p) => p.name === picked)

  const fill = (name: string) => {
    const sid = applyScenePreset(name)
    state.selection = sceneCells(sid)
    say(
      `${name} is in scene ${sceneLetter(sid)} of ${state.patches[state.pid].name}`,
    )
    shareUi.offersUndo = true
  }

  return (
    <div className="library-body" data-ui="kits">
      <LibraryList
        list="kits"
        items={names.map((name) => ({ id: name, name }))}
        picked={picked}
        onLoad={fill}
      />
      <aside className="library-panel">
        {kit && (
          <PickedItem name={kit.name}>
            <ol className="facts">
              {kit.voices.map((v, i) => (
                // biome-ignore lint/suspicious/noArrayIndexKey: positional slot: the index is its identity
                <li key={i}>
                  <span>{i + 1}</span> {v}
                </li>
              ))}
            </ol>
            <div className="toolbar">
              <Action
                icon="load"
                label="load"
                text={`Fill scene ${letter}`}
                title={`Voices 1–6 of scene ${letter} play this kit`}
                primary
                onClick={() => fill(kit.name)}
              />
              <PreviewButton
                id={`kit:${kit.name}`}
                voices={kitVoices(kit.name)}
                text="Preview"
              />
            </div>
          </PickedItem>
        )}
        <PanelSection title="Sequencer" className="library-actions">
          <div className="toolbar">
            <Action
              icon="steps"
              label="set seq one voice per step"
              text="One voice per step"
              title={TITLE.seqOneVoicePerStep}
              wide
              onClick={() => {
                setSeqOneVoicePerStep()
                say(
                  'SEQ set for the whole module: voice 1 on step 1 to voice 6 on step 6, 6 steps',
                )
              }}
            />
          </div>
        </PanelSection>
      </aside>
    </div>
  )
}

const CategoryFilters = ({ shown }: { shown: readonly Category[] }) => {
  const snap = useSnapshot(state)
  // a saved category nothing is in any more does not count
  const present = (on: readonly Category[]) =>
    shown.filter((c) => on.includes(c))
  const on = present(snap.browserCategory)
  return (
    <PanelSection title="Category">
      <div className="categories">
        <button
          type="button"
          aria-pressed={on.length === 0}
          onClick={() => {
            state.browserCategory = []
          }}
        >
          ALL
        </button>
        {shown.map((c) => (
          <button
            type="button"
            key={c}
            data-category={c}
            className={categoryClass(c)}
            aria-pressed={on.includes(c)}
            onClick={() => {
              const was = present(state.browserCategory)
              state.browserCategory = was.includes(c)
                ? was.filter((k) => k !== c)
                : [...was, c]
            }}
          >
            {c}
          </button>
        ))}
      </div>
    </PanelSection>
  )
}

// the picked sound. When the last clicked cell plays it, its actions take that cell, unsaved edits
// included; with several cells selected only the share link does, as Ctrl+C
const InstrumentPanel = ({
  id,
  current,
  edited,
}: {
  id: string
  current: boolean
  edited: boolean
}) => {
  const snap = useSnapshot(state)
  const inst = snap.library[id]
  const { sid, cid } = lastSelected(snap.selection)
  const inCell = current && snap.selection.length === 1
  const editedCell = () => state.patches[state.pid].scenes[sid].channels[cid]
  const sound = current
    ? snap.patches[snap.pid].scenes[sid].channels[cid]
    : inst.instrument
  const entry = () => state.library[id]
  const into =
    snap.selection.length === 1
      ? `${sceneLetter(sid)}${cid + 1}`
      : `${snap.selection.length} cells`
  return (
    <PickedItem
      key={id}
      name={inst.name}
      renameFrom={renameFrom(id)}
      onRename={(name) => {
        if (!inCell) return pick(renameInstrument(id, name))
        const cell = editedCell()
        cell.origin = renameInstrument(id, name, cell)
        pick(cell.origin)
      }}
      note={edited && `Edited in ${sceneLetter(sid)}${cid + 1}`}
    >
      <div className="sound">
        <dl className="facts">
          <dt>Category</dt>
          <dd className="category">
            <span className={categoryClass(categoryOf(inst))}>
              {categoryOf(inst) ?? '–'}
            </span>
          </dd>
          <dt>Algorithm</dt>
          <dd>{sound.al}</dd>
          <dt>Origin</dt>
          <dd>{inst.system ? 'Factory' : 'Yours'}</dd>
        </dl>
        <AlgorithmView al={sound.al} byOperator fb={sound.fb} />
      </div>
      <div className="toolbar">
        <Action
          icon="load"
          label="load"
          text={`Load into ${into}`}
          title={TITLE.loadInstrument}
          primary
          onClick={() => assignFromLibrary(id)}
        />
        <PreviewButton id={id} instrument={sound} text="Preview" />
        <Action
          icon="rename"
          text="Rename"
          title={inst.system ? TITLE.renameFactory : TITLE.renameInstrument}
          onClick={() => {
            libraryUi.renaming = true
          }}
        />
        <Action
          icon="copy"
          label="duplicate"
          text="Duplicate"
          title={TITLE.copyLibraryEntry}
          onClick={() => pick(duplicateEntry(id))}
        />
        <Action
          icon="export"
          text="Export"
          title={inCell ? TITLE.exportInstrument : TITLE.exportLibraryEntry}
          onClick={() =>
            inCell
              ? exportInstrument(
                  editedCell(),
                  channelName(editedCell(), state.library),
                )
              : exportInstrument(entry().instrument, entry().name)
          }
        />
        <Action
          icon="clip"
          label="daw clip"
          text="DAW clip"
          title={TITLE.recallInstrument}
          onClick={() =>
            inCell
              ? exportInstrumentRecall(
                  editedCell(),
                  channelName(editedCell(), state.library),
                )
              : exportInstrumentRecall(entry().instrument, entry().name)
          }
        />
        <Action
          icon="link"
          label="share link"
          text="Share link"
          title={current ? TITLE.shareInstrument : TITLE.shareLibraryEntry}
          onClick={() =>
            current
              ? copyCellLink(editedCell())
              : copyShareLink(entry().name, entry().instrument)
          }
        />
      </div>
    </PickedItem>
  )
}

const InstrumentsView = () => {
  const snap = useSnapshot(state)
  const ui = useSnapshot(shareUi)
  const all = Object.values(snap.library)
  const present = presentCategories(all, categoryOf)
  // a saved filter nothing is in any more does not count
  const on = present.filter((c) => snap.browserCategory.includes(c))
  const entries = all
    .filter((e) => {
      const c = categoryOf(e)
      return on.length === 0 || (c !== null && on.includes(c))
    })
    // Init, the blank sound, leads
    .sort(
      (a, b) =>
        Number(b.id === INIT_INSTRUMENT_ID) -
          Number(a.id === INIT_INSTRUMENT_ID) ||
        a.name.localeCompare(b.name, 'en', { numeric: true }),
    )
  const { sid, cid } = lastSelected(snap.selection)
  const cell = snap.patches[snap.pid].scenes[sid].channels[cid]
  const current = cell.origin
  const edited = isChannelDirty(cell, snap.library)
  const picked = usePicked(
    'instruments',
    entries.map((e) => e.id),
    current,
  )

  // an instrument a link added is the picked one
  useEffect(() => {
    if (ui.highlight) pick(ui.highlight)
  }, [ui.highlight])

  return (
    <div className="library-body">
      <LibraryList
        list="instruments"
        items={entries.map((e) => ({
          id: e.id,
          name: e.name,
          category: categoryOf(e),
        }))}
        picked={picked}
        current={current}
        edited={edited}
        highlight={ui.highlight ?? undefined}
        onLoad={assignFromLibrary}
        onOpen={(id) => {
          assignFromLibrary(id)
          state.browserOn = false
        }}
      />
      <aside className="library-panel">
        <CategoryFilters shown={present} />
        {picked && (
          <InstrumentPanel
            id={picked}
            current={picked === current}
            edited={picked === current && edited}
          />
        )}
        <PanelSection title="All instruments" className="library-actions">
          <div className="toolbar">
            <Action
              icon="import"
              text="Import"
              title={IMPORT_TITLE}
              onClick={importInstruments}
            />
            <Action
              icon="export"
              label="export library"
              text="Export"
              title={TITLE.exportLibrary}
              onClick={exportLibrary}
            />
          </div>
          <PickFromPatch />
        </PanelSection>
        <Piano sound={heard} />
      </aside>
    </div>
  )
}

// every cell of the open patch, by scene: one goes, unsaved edits included, into the selected cells
const PickFromPatch = () => {
  const snap = useSnapshot(state)
  return (
    <select
      aria-label="pick from patch"
      value=""
      onChange={(ev) => {
        const [sid, cid] = ev.target.value.split(':').map(Number)
        pick(state.patches[state.pid].scenes[sid].channels[cid].origin)
        assignFromChannel(sid, cid)
      }}
    >
      <option value="" disabled hidden>
        Pick from patch
      </option>
      {snap.patches[snap.pid].scenes.map((scene, sid) => (
        // biome-ignore lint/suspicious/noArrayIndexKey: positional slot: the index is its identity
        <optgroup key={sid} label={`Scene ${sceneLetter(sid)}`}>
          {scene.channels.map((ch, cid) => (
            // biome-ignore lint/suspicious/noArrayIndexKey: positional slot: the index is its identity
            <option key={cid} value={`${sid}:${cid}`}>
              {cid + 1} · {channelName(ch, snap.library)}
            </option>
          ))}
        </optgroup>
      ))}
    </select>
  )
}

export const Browser = () => {
  const snap = useSnapshot(state)

  const closeAction = () => {
    state.browserOn = false
  }
  usePopupEscape(closeAction, snap.browserOn)

  if (!snap.browserOn) return null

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
        <ForgetPicks />
        {snap.browserType === 'kits' ? <KitsView /> : <InstrumentsView />}
      </div>
    </Dialog>
  )
}
