import React from 'react'
import { proxy, useSnapshot } from 'valtio'
import { deepClone, subscribeKey } from 'valtio/utils'
import {
  addSharedInstrument,
  importPatchFile,
  pasteSharedScene,
  redoEdit,
  sceneCells,
  sceneLetter,
  selectedScene,
  state,
  undoEdit,
  undoUi,
} from './context'
import { useNoticeEscape } from './escape'
import { libraryUi } from './library-ui'
import { BRIEF_NOTICE_MS } from './notice-timing'
import { TITLE } from './section-actions'
import { ownsEditor } from './tab-owner'
import { copyName, toName } from './utils/names'
import type { PatchFile } from './utils/patchFile'
import {
  instrumentLinkFromUrl,
  instrumentLinkUrl,
  PATCH_PARAM,
  patchLinkFromUrl,
  patchLinkUrl,
  SCENE_PARAM,
  SHARE_PARAM,
  type SharedInstrument,
  type SharedScene,
  sceneLinkFromUrl,
  sceneLinkUrl,
} from './utils/shareLink'
import { XButton } from './x-button'

// not part of `state`: nothing here is persisted or synced
export const shareUi = proxy<{
  text: string
  error: boolean
  highlight: string
  pending: SharedInstrument | null
  pendingPatch: PatchFile | null
  pendingScene: SharedScene | null
  // the notice offers Undo for the edit it reports
  offersUndo: boolean
  // an Undid / Redid: it times out, and a popup opened after it does not carry it
  brief: boolean
}>({
  text: '',
  error: false,
  highlight: '',
  pending: null,
  pendingPatch: null,
  pendingScene: null,
  offersUndo: false,
  brief: false,
})

export const say = (text: string, error = false) => {
  shareUi.offersUndo = false
  shareUi.brief = false
  shareUi.text = text
  shareUi.error = error
}

let handled = false

const LINK_PARAMS = [SHARE_PARAM, PATCH_PARAM, SCENE_PARAM]

// Reads ?i=, ?p= and ?s= once per page load (React dev runs effects twice) and drops them from the
// address bar first, so a reload never shows them again.
export function openSharedLinkOnce() {
  if (handled) return
  handled = true
  const href = window.location.href
  const url = new URL(href)
  if (!LINK_PARAMS.some((p) => url.searchParams.has(p))) return
  for (const p of LINK_PARAMS) url.searchParams.delete(p)
  history.replaceState(null, '', url.pathname + url.search + url.hash)
  openLinkUrl(href)
}

type LinkCards = Pick<
  typeof shareUi,
  'pending' | 'pendingPatch' | 'pendingScene'
>

// every card a link carries, or why it carries none: decoded before anything on screen changes
function decodeLinkUrl(href: string): LinkCards | string {
  const decode = <T,>(what: string, from: (url: string) => T): T | string => {
    try {
      return from(href)
    } catch (e) {
      return `This link is not a valid ${what}: ${(e as Error).message}`
    }
  }
  const pending = decode('instrument', instrumentLinkFromUrl)
  if (typeof pending === 'string') return pending
  const pendingPatch = decode('patch', patchLinkFromUrl)
  if (typeof pendingPatch === 'string') return pendingPatch
  const pendingScene = decode('scene', sceneLinkFromUrl)
  if (typeof pendingScene === 'string') return pendingScene
  return { pending, pendingPatch, pendingScene }
}

// A valid link opens its card; nothing joins the library or the patches until the user asks.
function openLinkUrl(href: string): boolean {
  const cards = decodeLinkUrl(href)
  if (typeof cards === 'string') {
    say(cards, true)
    return false
  }
  Object.assign(shareUi, cards)
  return true
}

// a whole link, or its query (?i=…, p=…); null for text that is neither
const pastedLinkUrl = (text: string): string | null => {
  const t = text.trim()
  if (/^https?:\/\//i.test(t)) return t
  const query = t.replace(/^\?/, '')
  return /^[a-z]=/i.test(query) ? `${window.location.origin}/?${query}` : null
}

const linkParamsIn = (url: string): boolean => {
  try {
    const params = new URL(url).searchParams
    return LINK_PARAMS.some((p) => params.has(p))
  } catch {
    return false
  }
}

export const PASTE_LINK_HELP = `Paste an instrument, patch or scene link: the whole address or just its ?${SHARE_PARAM}=, ?${PATCH_PARAM}= or ?${SCENE_PARAM}= part`

// what the address bar does with a link, from pasted text; false when it is no editor link
export function openPastedLink(text: string): boolean {
  const url = pastedLinkUrl(text)
  if (url === null || !linkParamsIn(url)) {
    say(
      `Not an editor link: it needs ?${SHARE_PARAM}=, ?${PATCH_PARAM}= or ?${SCENE_PARAM}=`,
      true,
    )
    return false
  }
  if (!openLinkUrl(url)) return false
  state.browserOn = false // the libraries would cover the card
  libraryUi.patchOn = false
  return true
}

// Ctrl+V outside a text field: a link on the clipboard opens its card; other text is left alone
export function pasteEventLink(e: ClipboardEvent, own: string | null): boolean {
  const text = e.clipboardData?.getData('text/plain') ?? ''
  if (text === own) return false // the cell this tab copied: pasted as a cell, no card
  const url = pastedLinkUrl(text)
  if (url === null || !linkParamsIn(url)) return false
  openPastedLink(text) // a link that fails to decode is still a link: said, never pasted as cells
  return true
}

export function addPending() {
  if (!ownsEditor()) return
  const shared = shareUi.pending
  if (!shared) return
  const { id, reused } = addSharedInstrument(
    shared.name,
    deepClone(shared.instrument),
  )
  shareUi.pending = null
  const name = state.library[id].name
  shareUi.highlight = id
  say(
    reused
      ? `Already in your library: ${name}`
      : `Added to your library: ${name}`,
  )
  state.browserType = 'instruments'
  state.browserOn = true
}

export const dismissPending = () => {
  shareUi.pending = null
}

export const sayPatchAdded = ({
  patch,
  added,
}: ReturnType<typeof importPatchFile>) =>
  say(
    [
      `Imported patch: ${patch}`,
      added.length && `added to your library: ${added.join(', ')}`,
    ]
      .filter(Boolean)
      .join('; '),
  )

// a new patch, never over one: a taken name is named as Duplicate names a copy
const linkedPatchName = (taken: string[], name: string) =>
  taken.includes(name) ? copyName(taken, name) : toName(name)

export function addPendingPatch() {
  if (!ownsEditor()) return
  const file = shareUi.pendingPatch
  if (!file) return
  shareUi.pendingPatch = null
  sayPatchAdded(importPatchFile(file, linkedPatchName))
}

export const dismissPendingPatch = () => {
  shareUi.pendingPatch = null
}

export function pastePendingScene(sid: SceneId) {
  if (!ownsEditor()) return
  const shared = shareUi.pendingScene
  if (!shared) return
  const done = pasteSharedScene(shared, sid)
  shareUi.pendingScene = null
  state.selection = sceneCells(sid)
  say(
    [
      `Pasted into scene ${sceneLetter(sid)} of ${state.patches[state.pid].name}`,
      done.added.length && `added to your library: ${done.added.join(', ')}`,
    ]
      .filter(Boolean)
      .join('; '),
  )
  shareUi.offersUndo = true
}

export const dismissPendingScene = () => {
  shareUi.pendingScene = null
}

let briefs = 0
// Ctrl+Z, Ctrl+Shift+Z and the notice's Undo; false when there is nothing to take back
const stepBack = (step: () => string | null, done: string) => () => {
  if (!ownsEditor()) return false
  const label = step()
  if (label === null) return false
  say(`${done}: ${label}`)
  shareUi.brief = true
  const mine = ++briefs
  setTimeout(() => {
    if (shareUi.brief && briefs === mine) say('')
  }, BRIEF_NOTICE_MS)
  return true
}

const dropBrief = (open: boolean) => {
  if (open && shareUi.brief) say('')
}
subscribeKey(state, 'browserOn', dropBrief, true)
subscribeKey(libraryUi, 'patchOn', dropBrief, true)
export const undoLast = stepBack(undoEdit, 'Undid')
export const redoLast = stepBack(redoEdit, 'Redid')

async function copyLink(name: string, make: (base: string) => string) {
  let link: string
  try {
    link = make(`${window.location.origin}/`)
  } catch (e) {
    say(`Can't make a link for ${name}: ${(e as Error).message}`, true)
    return
  }
  try {
    await navigator.clipboard.writeText(link)
    say(`Link copied: ${name}`)
  } catch {
    say(`Copy this link: ${link}`)
  }
}

export const copyShareLink = (name: string, inst: Instrument) =>
  copyLink(name, (base) => instrumentLinkUrl(base, name, inst))

// a cell's sound, unsaved edits included, named after its library instrument: the Instrument 🔗 and Ctrl+C
export const cellLinkUrl = (base: string, cell: Channel): string =>
  instrumentLinkUrl(base, state.library[cell.origin].name, cell)

export const copyCellLink = (cell: Channel) =>
  copyLink(state.library[cell.origin].name, (base) => cellLinkUrl(base, cell))

// the selected scene when the selection is one whole scene of the patch, else the whole patch
export function copyPatchOrSceneLink(pid = state.pid) {
  const patch = state.patches[pid]
  const sid = pid === state.pid ? selectedScene(state.selection) : null
  if (sid === null)
    copyLink(`patch ${patch.name}`, (base) =>
      patchLinkUrl(base, patch, state.library),
    )
  else
    copyLink(`scene ${sceneLetter(sid)} of ${patch.name}`, (base) =>
      sceneLinkUrl(base, patch, sid, state.library),
    )
}

// shown inside a library popup while one is open (the modal would cover it), above the app otherwise
// one notice on screen: the browser's while it is showing, else the page's
export const ShareNotice = ({
  inBrowser = false,
  editorShown = true,
}: {
  inBrowser?: boolean
  editorShown?: boolean
}) => {
  const ui = useSnapshot(shareUi)
  const undo = useSnapshot(undoUi)
  const snap = useSnapshot(state)
  // only the Live notice takes Escape, after the grid's hold and selection
  useNoticeEscape(() => say(''), !inBrowser && ui.text === TITLE.liveOn)
  const lib = useSnapshot(libraryUi)
  const libraryOpen = snap.browserOn || lib.patchOn
  if (!ui.text || (libraryOpen && editorShown) !== inBrowser) return null
  return (
    <div
      className={`share-notice say-notice${ui.error ? ' error' : ''}`}
      role="status"
    >
      <span>{ui.text}</span>
      {ui.offersUndo && undo.undo > 0 && (
        <button
          type="button"
          className="card-action primary"
          onClick={undoLast}
        >
          Undo
        </button>
      )}
      <XButton title="Dismiss" onClick={() => say('')} />
    </div>
  )
}
