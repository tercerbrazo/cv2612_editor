import { useEffect, useState } from 'react'

// Views reached only by URL hash. The URL is the whole state — no persisted
// flag — so removing the hash hides them again.
export const HASH_VIEWS = {
  '#monitor': 'monitor', // internal bench: telemetry + calibration
  '#programmer': 'programmer', // internal: flashing over ICSP and MIDI
  '#firmware': 'firmware', // users: flashing over MIDI, releases only
} as const

export type HashView = (typeof HASH_VIEWS)[keyof typeof HASH_VIEWS]

const current = (): HashView | null =>
  (HASH_VIEWS as Record<string, HashView>)[window.location.hash] ?? null

export function useHashView(): HashView | null {
  const [view, setView] = useState(current)
  useEffect(() => {
    const onHashChange = () => setView(current())
    window.addEventListener('hashchange', onHashChange)
    return () => window.removeEventListener('hashchange', onHashChange)
  }, [])
  return view
}
