import { registerSW } from 'virtual:pwa-register'
import React from 'react'
import { createRoot } from 'react-dom/client'
import App from './App'
import { reloadWhenIdle } from './utils/appUpdate'

// the injected registerSW.js never reloads: an open page kept the old build after a deploy
registerSW({
  immediate: true,
  onNeedReload: () => reloadWhenIdle(() => window.location.reload()),
})

const container = document.getElementById('app')
if (!container) throw new Error('index.html has no #app element')
const root = createRoot(container)
root.render(<App />)
