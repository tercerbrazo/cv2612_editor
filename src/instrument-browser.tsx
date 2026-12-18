import React, { useEffect, useState } from 'react'
import { useSnapshot } from 'valtio'
import { PreviewButton } from './audio/PreviewButton'
import {
  addPatchPreset,
  applyScenePreset,
  assignFromChannel,
  assignFromLibrary,
  ChannelName,
  categoryOf,
  PRESETS,
  renameInstrument,
  sceneCells,
  sceneLetter,
  setSeqOneVoicePerStep,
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
  say,
  shareUi,
} from './share-notice'
import { UserName } from './user-name'
import {
  ALL_CATEGORIES,
  BROWSER_TABS,
  type BrowserTab,
  groupByCategory,
  presentCategories,
  toCategoryFilter,
} from './utils/categories'
import { lastSelected } from './utils/lastCell'
import { presetChannels } from './utils/scenePresets'
import { XButton } from './x-button'

// the browser's four columns, filled top to bottom
const grid = <T,>(items: readonly T[], entry: (item: T) => React.ReactNode) => {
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

// a kit's ▶ plays its voices 1-6 in turn; a patch kit's, those of its scene A
const kitVoices = (scene: string) =>
  presetChannels(PRESETS, scene, state.library)

const presetEntry = (
  name: string,
  title: string,
  scene: string,
  onPick: () => void,
): React.ReactNode => (
  <nav className="instrument-entry" key={name}>
    {/* biome-ignore lint/a11y/useValidAnchor: link used as a button; its handler calls preventDefault */}
    <a
      href="#"
      title={title}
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
  const letter = sceneLetter(lastSelected(snap.selection).sid)

  const pickScene = (name: string) => {
    const sid = applyScenePreset(name)
    if (sid === null) return
    state.selection = sceneCells(sid)
    say(
      `${name} is in scene ${sceneLetter(sid)} of ${state.patches[state.pid].name}`,
    )
    shareUi.offersUndo = true
  }
  const pickPatch = (preset: string) => {
    const name = addPatchPreset(preset)
    if (name) say(`New patch ${name}: ${preset}`)
  }

  return (
    <div className="instruments-list" data-ui="kits">
      <h4 className="library-section">
        Scene kits → voices 1–6 of scene {letter}
      </h4>
      {grid(PRESETS.scenes, (p) =>
        presetEntry(
          p.name,
          `Fill scene ${letter} with ${p.voices.map((v, i) => `${i + 1} ${v}`).join(', ')}`,
          p.name,
          () => pickScene(p.name),
        ),
      )}
      <h4 className="library-section">Patch kits → a new patch</h4>
      {grid(PRESETS.patches, (p) =>
        presetEntry(
          p.name,
          `New patch with ${p.scenes.map((s, i) => `${sceneLetter(i)} ${s}`).join(', ')}`,
          p.scenes[0],
          () => pickPatch(p.name),
        ),
      )}
    </div>
  )
}

const LibraryBrowser = ({ category }: { category: string }) => {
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
    (e) => category === ALL_CATEGORIES || categoryOf(e) === category,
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

  return (
    <div className="instruments-list">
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
    <div className="modal">
      <div
        className="modal-content"
        role="dialog"
        aria-label={BROWSER_TABS[snap.browserType]}
      >
        <div id="browser">
          <ShareNotice inBrowser />
          <nav>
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
            {snap.browserType === 'instruments' && (
              <>
                <span>Category:</span>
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
              </>
            )}
            <div className="spacer" />
            <PasteLink />
            <div className="toolbar">
              {snap.browserType === 'kits' && (
                <Action
                  icon="steps"
                  label="set seq one voice per step"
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
                icon="export"
                label="export library"
                title={TITLE.exportLibrary}
                onClick={exportLibrary}
              />
              <XButton title="Close" onClick={closeAction} />
            </div>
          </nav>
          <br />
          {snap.browserType === 'patch' ? (
            <PatchBrowser />
          ) : snap.browserType === 'kits' ? (
            <ScenePresets />
          ) : (
            <LibraryBrowser category={category} />
          )}
        </div>
      </div>
    </div>
  )
}
