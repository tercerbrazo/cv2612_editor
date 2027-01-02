import { proxy } from 'valtio'

export const PATCH_LIBRARY_TABS = {
  patches: 'Patches',
  kits: 'Kits',
} as const
export type PatchLibraryTab = keyof typeof PATCH_LIBRARY_TABS

export type PickList = 'instruments' | 'kits' | 'patches' | 'patchKits'

// not saved: the Patch Library opens on Patches
export const libraryUi = proxy({
  patchOn: false,
  patchTab: 'patches' as PatchLibraryTab,
  // each list's picked item; the piano and Controller In play the instruments' one
  picked: {} as Partial<Record<PickList, string>>,
  renaming: false, // the picked item's name is a field on the panel
})
