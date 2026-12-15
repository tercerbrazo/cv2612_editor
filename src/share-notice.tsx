import React from 'react'
import { proxy, useSnapshot } from 'valtio'
import { addSharedInstrument, state } from './context'
import {
  instrumentLinkFromUrl,
  instrumentLinkUrl,
  SHARE_PARAM,
  type SharedInstrument,
} from './utils/shareLink'

// not part of `state`: nothing here is persisted or synced
export const shareUi = proxy<{
  text: string
  error: boolean
  highlight: string
  pending: SharedInstrument | null
}>({
  text: '',
  error: false,
  highlight: '',
  pending: null,
})

export const say = (text: string, error = false) => {
  shareUi.text = text
  shareUi.error = error
}

let handled = false

// Reads ?i= once per page load (React dev runs effects twice) and drops it from the
// address bar first, so a reload never shows it again. A valid link opens the card; nothing
// joins the library until the user asks.
export function openSharedLinkOnce() {
  if (handled) return
  handled = true
  const href = window.location.href
  const url = new URL(href)
  if (!url.searchParams.has(SHARE_PARAM)) return
  url.searchParams.delete(SHARE_PARAM)
  history.replaceState(null, '', url.pathname + url.search + url.hash)
  try {
    shareUi.pending = instrumentLinkFromUrl(href)
  } catch (e) {
    say(`This link is not a valid instrument: ${(e as Error).message}`, true)
  }
}

export function addPending() {
  const shared = shareUi.pending
  if (!shared) return
  shareUi.pending = null
  const { id, reused } = addSharedInstrument(
    shared.name,
    structuredClone(shared.instrument),
  )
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

export async function copyShareLink(name: string, inst: Instrument) {
  const link = instrumentLinkUrl(`${window.location.origin}/`, name, inst)
  try {
    await navigator.clipboard.writeText(link)
    say(`Link copied: ${name}`)
  } catch {
    say(`Copy this link: ${link}`)
  }
}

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
  if (!ui.text || (snap.browserOn && editorShown) !== inBrowser) return null
  return (
    <div className={`share-notice${ui.error ? ' error' : ''}`} role="status">
      <span>{ui.text}</span>
      <button type="button" title="Dismiss" onClick={() => say('')}>
        ×
      </button>
    </div>
  )
}
