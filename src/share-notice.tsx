import React from 'react'
import { proxy, useSnapshot } from 'valtio'
import { addSharedInstrument, state } from './context'
import { instrumentLinkFromUrl, instrumentLinkUrl, SHARE_PARAM } from './utils/shareLink'

// not part of `state`: nothing here is persisted or synced
export const shareUi = proxy({ text: '', error: false, highlight: '' })

const say = (text: string, error = false) => {
  shareUi.text = text
  shareUi.error = error
}

let handled = false

// Reads ?i= once per page load (React dev runs effects twice) and drops it from the
// address bar first, so neither a reload nor a broken link can add anything twice.
export function openSharedLinkOnce() {
  if (handled) return
  handled = true
  const href = window.location.href
  const url = new URL(href)
  if (!url.searchParams.has(SHARE_PARAM)) return
  url.searchParams.delete(SHARE_PARAM)
  history.replaceState(null, '', url.pathname + url.search + url.hash)
  try {
    const shared = instrumentLinkFromUrl(href)
    if (!shared) return
    const { id, reused } = addSharedInstrument(shared.name, shared.instrument)
    const name = state.library[id].name
    shareUi.highlight = id
    say(reused ? `Already in your library: ${name}` : `Added to your library: ${name}`)
    state.browserType = 'library'
    state.browserOn = true
  } catch (e) {
    say(`This link is not a valid instrument: ${(e as Error).message}`, true)
  }
}

export async function copyShareLink(name: string, inst: Instrument) {
  const link = instrumentLinkUrl(window.location.origin + '/', name, inst)
  try {
    await navigator.clipboard.writeText(link)
    say(`Link copied: ${name}`)
  } catch {
    say(`Copy this link: ${link}`)
  }
}

// shown inside the library browser while it is open (the modal would cover it), above the app otherwise
export const ShareNotice = ({ inBrowser = false }: { inBrowser?: boolean }) => {
  const ui = useSnapshot(shareUi)
  const snap = useSnapshot(state)
  if (!ui.text || snap.browserOn !== inBrowser) return null
  return (
    <div className={`share-notice${ui.error ? ' error' : ''}`} role="status">
      <span>{ui.text}</span>
      <button title="Dismiss" onClick={() => say('')}>
        ×
      </button>
    </div>
  )
}
