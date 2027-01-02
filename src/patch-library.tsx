import React from 'react'
import { useSnapshot } from 'valtio'
import { deepClone } from 'valtio/utils'
import { PreviewButton } from './audio/PreviewButton'
import {
  addPatch,
  addPatchPreset,
  createPatch,
  PRESETS,
  renamePatch,
  sceneLetter,
  selectedScene,
  state,
} from './context'
import { usePopupEscape } from './escape'
import { Action } from './icons'
import { kitVoices } from './instrument-browser'
import { onLibraryKey } from './library-keys'
import {
  libraryUi,
  PATCH_LIBRARY_TABS,
  type PatchLibraryTab,
} from './library-ui'
import {
  ForgetPicks,
  LibraryList,
  PanelSection,
  PickedItem,
  usePicked,
} from './library-view'
import { Dialog } from './modal'
import { exportPatch, exportPatchRecall, importPatch } from './patch-files'
import { TITLE } from './section-actions'
import { copyPatchOrSceneLink, say } from './share-notice'
import { askName } from './utils/askName'
import { copyName } from './utils/names'
import { XButton } from './x-button'

const createPatchAction = () => {
  const name = askName('Patch name:')
  if (!name) return
  state.pid = addPatch(deepClone(createPatch(name)))
  libraryUi.picked.patches = state.pid
}

const copyPatchAction = (pid: string) => {
  const source = state.patches[pid]
  const taken = Object.values(state.patches).map((p) => p.name)
  const name = askName('Patch name:', copyName(taken, source.name))
  if (!name) return
  state.pid = addPatch({ ...deepClone(source), name })
  libraryUi.picked.patches = state.pid
}

// the patch being played switches first: the pid change syncs the module against the patch it leaves
const deletePatchAction = (pid: string) => {
  const ids = Object.keys(state.patches)
  if (ids.length < 2) return
  if (!window.confirm(`Delete the patch "${state.patches[pid].name}"?`)) return
  if (pid === state.pid) {
    const at = ids.indexOf(pid)
    state.pid = ids[at > 0 ? at - 1 : 1]
  }
  delete state.patches[pid]
  libraryUi.picked.patches = state.pid
}

const openPatch = (pid: string) => {
  state.pid = pid
  libraryUi.patchOn = false
}

const PatchesView = () => {
  const snap = useSnapshot(state)
  const patches = Object.values(snap.patches)
  const picked = usePicked(
    'patches',
    patches.map((p) => p.id),
    snap.pid,
  )
  const patch = picked === undefined ? undefined : snap.patches[picked]
  const linkScene = selectedScene(snap.selection)
  const sounds = new Set(
    patch?.scenes.flatMap((s) =>
      s.channels.map((c) => snap.library[c.origin]?.name),
    ),
  )
  return (
    <div className="library-body" data-ui="patch-list">
      <LibraryList
        list="patches"
        items={patches}
        picked={picked}
        current={snap.pid}
        onLoad={openPatch}
      />
      <aside className="library-panel">
        {patch && (
          <PickedItem
            key={patch.id}
            name={patch.name}
            onRename={(name) => renamePatch(patch.id, name)}
          >
            <dl className="facts">
              <dt>Instruments</dt>
              <dd>{[...sounds].join(', ')}</dd>
            </dl>
            <div className="toolbar">
              <Action
                icon="load"
                label="load"
                text="Open"
                title={TITLE.openPatch}
                primary
                onClick={() => openPatch(patch.id)}
              />
              <Action
                icon="rename"
                text="Rename"
                title={TITLE.renamePatch}
                onClick={() => {
                  libraryUi.renaming = true
                }}
              />
              <Action
                icon="copy"
                label="duplicate"
                text="Duplicate"
                title={TITLE.copyPatch}
                onClick={() => copyPatchAction(patch.id)}
              />
              <Action
                icon="export"
                text="Export"
                title={TITLE.exportPatch}
                onClick={() => exportPatch(patch.id)}
              />
              <Action
                icon="clip"
                label="daw clip"
                text="DAW clip"
                title={TITLE.recallPatch}
                onClick={() => exportPatchRecall(patch.id)}
              />
              <Action
                icon="link"
                label="share link"
                text="Share link"
                title={
                  patch.id === snap.pid && linkScene !== null
                    ? TITLE.shareScene(sceneLetter(linkScene))
                    : TITLE.sharePatch
                }
                onClick={() => copyPatchOrSceneLink(patch.id)}
              />
              <Action
                icon="delete"
                text="Delete"
                title={TITLE.deletePatch}
                disabled={patches.length < 2}
                onClick={() => deletePatchAction(patch.id)}
              />
            </div>
          </PickedItem>
        )}
        <PanelSection title="All patches" className="library-actions">
          <div className="toolbar">
            <Action
              icon="create"
              label="new"
              text="New"
              title={TITLE.createPatch}
              onClick={createPatchAction}
            />
            <Action
              icon="import"
              text="Import"
              title={TITLE.importPatch}
              onClick={importPatch}
            />
          </div>
        </PanelSection>
      </aside>
    </div>
  )
}

const PatchKitsView = () => {
  const names = PRESETS.patches.map((p) => p.name)
  const picked = usePicked('patchKits', names)
  const kit = PRESETS.patches.find((p) => p.name === picked)
  const create = (kitName: string) => {
    const name = addPatchPreset(kitName)
    if (name) say(`New patch ${name}: ${kitName}`)
  }
  return (
    <div className="library-body" data-ui="patch-kits">
      <LibraryList
        list="patchKits"
        items={names.map((name) => ({ id: name, name }))}
        picked={picked}
        onLoad={create}
      />
      <aside className="library-panel">
        {kit && (
          <PickedItem name={kit.name}>
            <ol className="facts">
              {kit.scenes.map((s, i) => (
                // biome-ignore lint/suspicious/noArrayIndexKey: positional slot: the index is its identity
                <li key={i}>
                  <span>{sceneLetter(i)}</span> {s}
                </li>
              ))}
            </ol>
            <div className="toolbar">
              <Action
                icon="create"
                label="load"
                text="New patch"
                title="A new patch with one scene kit in each scene"
                primary
                onClick={() => create(kit.name)}
              />
              <PreviewButton
                id={`kit:${kit.name}`}
                voices={kitVoices(kit.scenes[0])}
                text="Preview"
              />
            </div>
          </PickedItem>
        )}
      </aside>
    </div>
  )
}

export const PatchLibrary = () => {
  const ui = useSnapshot(libraryUi)
  const close = () => {
    libraryUi.patchOn = false
  }
  usePopupEscape(close, ui.patchOn)
  if (!ui.patchOn) return null

  return (
    <Dialog
      className="library-page"
      backdrop="modal page"
      label={`Patch library: ${PATCH_LIBRARY_TABS[ui.patchTab]}`}
    >
      {/* biome-ignore lint/a11y/noStaticElementInteractions: keys of the rows and tabs inside */}
      <div id="patch-library" onKeyDown={onLibraryKey}>
        <nav className="library-head">
          <div className="browser-tabs" data-ui="patch-library-tabs">
            {(Object.keys(PATCH_LIBRARY_TABS) as PatchLibraryTab[]).map((t) => (
              // biome-ignore lint/a11y/useValidAnchor: tab used as a button, like the view tabs
              <a
                href="#"
                key={t}
                data-tab={t}
                className={ui.patchTab === t ? 'active' : ''}
                onClick={(ev) => {
                  ev.preventDefault()
                  libraryUi.patchTab = t
                }}
              >
                {PATCH_LIBRARY_TABS[t]}
              </a>
            ))}
          </div>
          <XButton title="Close" large onClick={close} />
        </nav>
        <ForgetPicks />
        {ui.patchTab === 'kits' ? <PatchKitsView /> : <PatchesView />}
      </div>
    </Dialog>
  )
}
