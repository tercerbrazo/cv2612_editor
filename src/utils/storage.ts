// The only module that touches localStorage (biome noRestrictedGlobals); every key is declared here.
export const STORAGE_KEY = {
  lastState: 'lastState',
  // a save this editor cannot read is kept here, never overwritten, until the user downloads or dismisses it
  lastStateUnreadable: 'lastState.unreadable',
  midiInId: 'midiInId',
  midiOutId: 'midiOutId',
  onModule: 'cv2612.onModule',
  live: 'cv2612.follow', // its first name: a saved choice carries over
  lastCell: 'cv2612.lastCell',
  speedPreset: 'speedPreset',
} as const

export const panelOpenKey = (id: string) => `panel.${id}.open` as const

type StorageKey =
  | (typeof STORAGE_KEY)[keyof typeof STORAGE_KEY]
  | ReturnType<typeof panelOpenKey>

export const readItem = (key: StorageKey): string | null =>
  localStorage.getItem(key)

export const writeItem = (key: StorageKey, value: string): void =>
  localStorage.setItem(key, value)

export const removeItem = (key: StorageKey): void =>
  localStorage.removeItem(key)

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
