// The only module that touches localStorage (biome noRestrictedGlobals); every key is declared here.
import { proxy } from 'valtio'
import { ownsEditor } from '../tab-owner.ts'

// owner: the editor's work, written only by the tab that owns it (tab-owner.ts); shared: last tab wins
const KEYS = {
  lastState: ['lastState', 'owner'],
  // a save this editor cannot read is kept here, never overwritten, until the user downloads or dismisses it
  lastStateUnreadable: ['lastState.unreadable', 'shared'],
  lastStateUnreadableMore: ['lastState.unreadable.more', 'shared'],
  midiInId: ['midiInId', 'shared'],
  midiOutId: ['midiOutId', 'shared'],
  onModule: ['cv2612.onModule', 'owner'],
  // the module's firmware as last flashed, read or picked here: what the editor may send it
  fwTarget: ['cv2612.fwTarget', 'shared'],
  // the newest stable firmware this browser was told about
  fwReleaseSeen: ['cv2612.fwReleaseSeen', 'shared'],
  live: ['cv2612.follow', 'owner'], // its first name: a saved choice carries over
  lastCell: ['cv2612.lastCell', 'owner'],
  speedPreset: ['speedPreset', 'shared'],
  // what a tab taken over mid-send could not send; the new owner reads it as it lands
  sendCut: ['cv2612.sendCut', 'shared'],
  // also written by the tutorial's own language links (public/manual-doc/lang.js)
  lang: ['cv2612.lang', 'shared'],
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

// keys the browser refused to store, with its reason; cleared by the next write that succeeds
export const storageUi = proxy<{ failed: Record<string, string> }>({
  failed: {},
})

// every localStorage call: a full or blocked storage is reported, never thrown or swallowed
const guarded = <T>(key: StorageKey, op: () => T, fallback: T): T => {
  try {
    const v = op()
    if (key in storageUi.failed) delete storageUi.failed[key]
    return v
  } catch (e) {
    storageUi.failed[key] =
      e instanceof Error ? `${e.name}: ${e.message}` : String(e)
    return fallback
  }
}

export const readItem = (key: StorageKey): string | null =>
  guarded(key, () => localStorage.getItem(key), null)

export const writeItem = (key: StorageKey, value: string): boolean =>
  mayWrite(key) &&
  guarded(
    key,
    () => {
      localStorage.setItem(key, value)
      return true
    },
    false,
  )

export const removeItem = (key: StorageKey): boolean =>
  mayWrite(key) &&
  guarded(
    key,
    () => {
      localStorage.removeItem(key)
      return true
    },
    false,
  )

// null: never picked; '': the user picked Not Connected
export const loadMidiOutId = (): string | null =>
  readItem(STORAGE_KEY.midiOutId)

// the user's pick only (MidiIO.chooseMidiOut): a device briefly absent never reaches here
export const saveMidiOutId = (id: string): boolean =>
  writeItem(STORAGE_KEY.midiOutId, id)

// another tab wrote `key` (the browser's storage event never fires in the writing tab)
export const onSharedWrite = (
  key: StorageKey,
  fn: (value: string | null) => void,
): void => {
  if (typeof window === 'undefined') return // node, no other tab to write
  window.addEventListener('storage', (e) => {
    if (e.key === key) fn(e.newValue)
  })
}
