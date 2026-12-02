import { useEffect, useState } from 'react'

// Internal tools, reached only by URL hash. The URL is the whole state — no
// persisted flag — so removing the hash hides them again.
export const INTERNAL_HASHES = {
  '#monitor': 'monitor', // telemetry + calibration
  '#programmer': 'programmer', // flashing over ICSP and MIDI
} as const

export type InternalTab = (typeof INTERNAL_HASHES)[keyof typeof INTERNAL_HASHES]

// Public page with its own path (shareable, linked from the header): what the user
// does to the module itself (firmware, calibration), not to its sound.
export const SYSTEM_PATH = '/system'
// The user manual: a self-contained page in public/, shown in its own tab
export const MANUAL_PATH = '/manual'

const current = (): InternalTab | null =>
  (INTERNAL_HASHES as Record<string, InternalTab>)[window.location.hash] ?? null

export function useInternalTab(): InternalTab | null {
  const [tab, setTab] = useState(current)
  useEffect(() => {
    const onHashChange = () => setTab(current())
    window.addEventListener('hashchange', onHashChange)
    return () => window.removeEventListener('hashchange', onHashChange)
  }, [])
  return tab
}

export const isSystemPage = (): boolean =>
  window.location.pathname.replace(/\/+$/, '') === SYSTEM_PATH

export const isManualPage = (): boolean =>
  window.location.pathname.replace(/\/+$/, '') === MANUAL_PATH
