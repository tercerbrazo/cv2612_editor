import { useEffect, useState } from 'react'

// Admin mode: what needs the Uno or can leave the module where a user can't recover it
// (ICSP, dev builds, EEPROM, Monitor). URL-only, never persisted: drop the hash to leave.
export const ADMIN_HASH = '#admin'

// pre-admin bookmarks, mapped to the tab they used to open
const LEGACY_ADMIN_HASHES: Record<string, 'system' | 'monitor'> = {
  '#programmer': 'system',
  '#monitor': 'monitor',
}

// Public page with its own path (shareable, linked from the header): what the user
// does to the module itself (firmware, calibration), not to its sound.
export const SETUP_PATH = '/setup'
// the page's former path: still served, rewritten to SETUP_PATH on load
export const LEGACY_SETUP_PATH = '/system'
// The user manual: a self-contained page in public/, shown in its own tab
export const MANUAL_PATH = '/manual'
// never `${MANUAL_PATH}.html`: Netlify and Workbox (cleanURLs) would serve it at MANUAL_PATH
export const MANUAL_FILE = '/manual-doc.html'

// The URL to show when the manual reports a section, or null to leave it alone (admin, other tab, junk).
export function manualSectionUrl(
  pathname: string,
  hash: string,
  section: unknown,
): string | null {
  if (hash === ADMIN_HASH || pathname.replace(/\/+$/, '') !== MANUAL_PATH)
    return null
  if (
    typeof section !== 'string' ||
    !/^#[a-z0-9-]*$/i.test(section) ||
    section === ADMIN_HASH
  )
    return null
  return MANUAL_PATH + section
}

// Rewrites a legacy hash to #admin once, returning the tab it pointed at.
export function takeLegacyAdminTab(): 'system' | 'monitor' | null {
  const tab = LEGACY_ADMIN_HASHES[window.location.hash] ?? null
  if (tab)
    history.replaceState(
      null,
      '',
      window.location.pathname + window.location.search + ADMIN_HASH,
    )
  return tab
}

const isAdmin = (): boolean => window.location.hash === ADMIN_HASH

export function useAdmin(
  onLegacyTab: (tab: 'system' | 'monitor') => void,
): boolean {
  const [admin, setAdmin] = useState(isAdmin)
  useEffect(() => {
    const onHashChange = () => {
      const tab = takeLegacyAdminTab()
      if (tab) onLegacyTab(tab)
      setAdmin(isAdmin())
    }
    window.addEventListener('hashchange', onHashChange)
    return () => window.removeEventListener('hashchange', onHashChange)
  }, [onLegacyTab])
  return admin
}

// true on the Setup page; its legacy path is rewritten to SETUP_PATH, query and hash kept
export const isSetupPage = (): boolean => {
  const path = window.location.pathname.replace(/\/+$/, '')
  if (path === LEGACY_SETUP_PATH)
    history.replaceState(
      null,
      '',
      SETUP_PATH + window.location.search + window.location.hash,
    )
  return path === SETUP_PATH || path === LEGACY_SETUP_PATH
}

export const isManualPage = (): boolean =>
  window.location.pathname.replace(/\/+$/, '') === MANUAL_PATH
