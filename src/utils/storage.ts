// The only module that touches localStorage (biome noRestrictedGlobals); every key is declared here.
import { ownsEditor } from '../tab-owner.ts'

// owner: the editor's work, written only by the tab that owns it (tab-owner.ts); shared: last tab wins
const KEYS = {
  lastState: ['lastState', 'owner'],
  // a save this editor cannot read is kept here, never overwritten, until the user downloads or dismisses it
  lastStateUnreadable: ['lastState.unreadable', 'shared'],
  midiInId: ['midiInId', 'shared'],
  midiOutId: ['midiOutId', 'shared'],
  onModule: ['cv2612.onModule', 'owner'],
  live: ['cv2612.follow', 'owner'], // its first name: a saved choice carries over
  lastCell: ['cv2612.lastCell', 'owner'],
  speedPreset: ['speedPreset', 'shared'],
} as const satisfies Record<string, readonly [string, 'owner' | 'shared']>

type Keys = typeof KEYS
export const STORAGE_KEY = Object.fromEntries(
  Object.entries(KEYS).map(([k, [name]]) => [k, name]),
) as { [K in keyof Keys]: Keys[K][0] }

const OWNER_KEYS: ReadonlySet<string> = new Set(
  Object.values(KEYS)
    .filter(([, scope]) => scope === 'owner')
    .map(([name]) => name),
)
export const isOwnerKey = (key: string): boolean => OWNER_KEYS.has(key)

export const panelOpenKey = (id: string) => `panel.${id}.open` as const

type StorageKey =
  | (typeof STORAGE_KEY)[keyof typeof STORAGE_KEY]
  | ReturnType<typeof panelOpenKey>

// a tab that does not own the editor writes nothing of it; false says the write was refused
const mayWrite = (key: StorageKey): boolean => !isOwnerKey(key) || ownsEditor()

export const readItem = (key: StorageKey): string | null =>
  localStorage.getItem(key)

export const writeItem = (key: StorageKey, value: string): boolean => {
  if (!mayWrite(key)) return false
  localStorage.setItem(key, value)
  return true
}

export const removeItem = (key: StorageKey): boolean => {
  if (!mayWrite(key)) return false
  localStorage.removeItem(key)
  return true
}

export const loadMidiOutId = (): string | null => {
  try {
    return localStorage.getItem(STORAGE_KEY.midiOutId)
  } catch {
    return null // storage blocked (private window): nothing was saved
  }
}

// '' is never stored: a statechange while the saved device is briefly absent would erase it for good
export const saveMidiOutId = (id: string): void => {
  if (id === '') return
  try {
    localStorage.setItem(STORAGE_KEY.midiOutId, id)
  } catch {
    // storage blocked: the selection just won't survive a reload
  }
}
