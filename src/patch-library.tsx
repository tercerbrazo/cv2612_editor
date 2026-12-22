import React from 'react'
import { useSnapshot } from 'valtio'
import { deepClone } from 'valtio/utils'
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
import { ACTION_COLS, grid, presetEntry } from './instrument-browser'
import {
  libraryUi,
  PATCH_LIBRARY_TABS,
  type PatchLibraryTab,
} from './library-ui'
import { Dialog } from './modal'
import { exportPatch, exportPatchRecall, importPatch } from './patch-files'
import { TITLE } from './section-actions'
import { copyPatchOrSceneLink, ShareNotice, say } from './share-notice'
import { UserName } from './user-name'
import { askName } from './utils/askName'
import { copyName } from './utils/names'
import { XButton } from './x-button'

const createPatchAction = () => {
  const name = askName('Patch name:')
  if (!name) return
  state.pid = addPatch(deepClone(createPatch(name)))
}

const copyPatchAction = (pid: string) => {
  const source = state.patches[pid]
  const taken = Object.values(state.patches).map((p) => p.name)
  const name = askName('Patch name:', copyName(taken, source.name))
  if (!name) return
  state.pid = addPatch({ ...deepClone(source), name })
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
}

const renamePatchAction = (pid: string) => {
  const name = askName('Patch name:', state.patches[pid].name)
  if (name) renamePatch(pid, name)
}

const PatchList = () => {
  const snap = useSnapshot(state)
  const linkScene = selectedScene(snap.selection)
  const lastOne = Object.keys(snap.patches).length < 2

  return (
    <div className="instruments-list" data-ui="patch-list">
      {grid(
        Object.values(snap.patches),
        (p) => {
          const current = p.id === snap.pid
          return (
            <nav
              className={`instrument-entry${current ? ' current' : ''}`}
              key={p.id}
            >
              {/* biome-ignore lint/a11y/useValidAnchor: link used as a button; its handler calls preventDefault */}
              <a
                href="#"
                title={p.name}
                aria-current={current || undefined}
                onClick={(ev) => {
                  ev.preventDefault()
                  state.pid = p.id
                  libraryUi.patchOn = false
                }}
              >
                <UserName name={p.name} />
              </a>
              <div className="toolbar">
                <div className="row-actions">
                  <Action
                    icon="rename"
                    title={TITLE.renamePatch}
                    onClick={() => renamePatchAction(p.id)}
                  />
                  <Action
                    icon="copy"
                    label="duplicate"
                    title={TITLE.copyPatch}
                    onClick={() => copyPatchAction(p.id)}
                  />
                  <Action
                    icon="export"
                    title={TITLE.exportPatch}
                    onClick={() => exportPatch(p.id)}
                  />
                  <Action
                    icon="clip"
                    label="daw clip"
                    title={TITLE.recallPatch}
                    onClick={() => exportPatchRecall(p.id)}
                  />
                  <Action
                    icon="link"
                    label="share link"
                    title={
                      current && linkScene !== null
                        ? TITLE.shareScene(sceneLetter(linkScene))
                        : TITLE.sharePatch
                    }
                    onClick={() => copyPatchOrSceneLink(p.id)}
                  />
                  <Action
                    icon="delete"
                    title={TITLE.deletePatch}
                    disabled={lastOne}
                    onClick={() => deletePatchAction(p.id)}
                  />
                </div>
              </div>
            </nav>
          )
        },
        ACTION_COLS,
      )}
    </div>
  )
}

const PatchKits = () => (
  <div className="instruments-list" data-ui="patch-kits">
    <h4 className="library-section">Patch kits → a new patch</h4>
    {grid(PRESETS.patches, (p) =>
      presetEntry(
        p.name,
        `New patch with ${p.scenes.map((s, i) => `${sceneLetter(i)} ${s}`).join(', ')}`,
        p.scenes[0],
        () => {
          const name = addPatchPreset(p.name)
          if (name) say(`New patch ${name}: ${p.name}`)
        },
      ),
    )}
  </div>
)

export const PatchLibrary = () => {
  const ui = useSnapshot(libraryUi)
  const close = () => {
    libraryUi.patchOn = false
  }
  usePopupEscape(close, ui.patchOn)
  if (!ui.patchOn) return null

  return (
    <Dialog
      className="modal-content"
      label={`Patch library: ${PATCH_LIBRARY_TABS[ui.patchTab]}`}
    >
      <div id="patch-library" className="library">
        <ShareNotice inBrowser />
        <nav>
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
          <div className="spacer" />
          <div className="toolbar">
            <Action
              icon="create"
              label="new"
              title={TITLE.createPatch}
              onClick={createPatchAction}
            />
            <Action
              icon="import"
              title={TITLE.importPatch}
              onClick={importPatch}
            />
            <XButton title="Close" onClick={close} />
          </div>
        </nav>
        <br />
        {ui.patchTab === 'kits' ? <PatchKits /> : <PatchList />}
      </div>
    </Dialog>
  )
}
