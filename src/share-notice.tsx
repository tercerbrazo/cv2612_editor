import React from 'react'
import { proxy, useSnapshot } from 'valtio'
import { deepClone } from 'valtio/utils'
import { addSharedInstrument, importPatchFile, state } from './context'
import { useEscape } from './escape'
import { TITLE } from './section-actions'
import type { PatchFile } from './utils/patchFile'
import {
  copyName,
  instrumentLinkFromUrl,
  instrumentLinkUrl,
  PATCH_PARAM,
  patchLinkFromUrl,
  patchLinkUrl,
  SHARE_PARAM,
  type SharedInstrument,
} from './utils/shareLink'
import { XButton } from './x-button'

// not part of `state`: nothing here is persisted or synced
export const shareUi = proxy<{
  text: string
  error: boolean
  highlight: string
  pending: SharedInstrument | null
  pendingPatch: PatchFile | null
}>({
  text: '',
  error: false,
  highlight: '',
  pending: null,
  pendingPatch: null,
})

export const say = (text: string, error = false) => {
  shareUi.text = text
  shareUi.error = error
}

let handled = false

// Reads ?i= and ?p= once per page load (React dev runs effects twice) and drops them from the
// address bar first, so a reload never shows them again. A valid link opens its card; nothing
// joins the library or the patches until the user asks.
export function openSharedLinkOnce() {
  if (handled) return
  handled = true
  const href = window.location.href
  const url = new URL(href)
  if (!url.searchParams.has(SHARE_PARAM) && !url.searchParams.has(PATCH_PARAM))
    return
  url.searchParams.delete(SHARE_PARAM)
  url.searchParams.delete(PATCH_PARAM)
  history.replaceState(null, '', url.pathname + url.search + url.hash)
  try {
    shareUi.pending = instrumentLinkFromUrl(href)
  } catch (e) {
    say(`This link is not a valid instrument: ${(e as Error).message}`, true)
  }
  try {
    shareUi.pendingPatch = patchLinkFromUrl(href)
  } catch (e) {
    say(`This link is not a valid patch: ${(e as Error).message}`, true)
  }
}

export function addPending() {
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
  state.browserType = 'library'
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
  taken.includes(name) ? copyName(taken, name) : name

export function addPendingPatch() {
  const file = shareUi.pendingPatch
  if (!file) return
  shareUi.pendingPatch = null
  sayPatchAdded(importPatchFile(file, linkedPatchName))
}

export const dismissPendingPatch = () => {
  shareUi.pendingPatch = null
}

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

export const copyPatchLink = (patch: Patch, library: Library) =>
  copyLink(`patch ${patch.name}`, (base) => patchLinkUrl(base, patch, library))

// shown inside the library browser while it is open (the modal would cover it), above the app otherwise
// one notice on screen: the browser's while it is showing, else the page's
export const ShareNotice = ({
  inBrowser = false,
  editorShown = true,
}: {
  inBrowser?: boolean
  editorShown?: boolean
}) => {
  const ui = useSnapshot(shareUi)
  const snap = useSnapshot(state)
  // only the Live notice takes Escape: the others leave it to the grid
  useEscape(() => say(''), !inBrowser && ui.text === TITLE.liveOn)
  if (!ui.text || (snap.browserOn && editorShown) !== inBrowser) return null
  return (
    <div className={`share-notice${ui.error ? ' error' : ''}`} role="status">
      <span>{ui.text}</span>
      <XButton title="Dismiss" onClick={() => say('')} />
    </div>
  )
}
