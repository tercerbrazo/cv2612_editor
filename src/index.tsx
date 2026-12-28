import { registerSW } from 'virtual:pwa-register'
import React from 'react'
import { createRoot } from 'react-dom/client'
import App from './App'
import MidiIO from './midi-io'
import { claimEditor, ownsEditor } from './tab-owner'
import { checkForUpdates, reloadWhenIdle } from './utils/appUpdate'

// the injected registerSW.js never reloads: an open page kept the old build after a deploy
registerSW({
  immediate: true,
  onNeedReload: () => reloadWhenIdle(() => window.location.reload(), MidiIO),
  onRegisteredSW: (_url, reg) => {
    if (reg) checkForUpdates(reg)
  },
})

// leaving mid-SYNC leaves the module half-written; a read-only tab sends nothing to lose
window.addEventListener('beforeunload', (e) => {
  if (!MidiIO.outBusy() || !ownsEditor()) return
  e.preventDefault()
  e.returnValue = true // Chrome < 119 ignores preventDefault here
})

const container = document.getElementById('app')
if (!container) throw new Error('index.html has no #app element')
const root = createRoot(container)
// before the first render: a read-only tab never sends the module its boot-time CCs
claimEditor().then(() => root.render(<App />))
