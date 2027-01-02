import { proxy } from 'valtio'

export const PATCH_LIBRARY_TABS = {
  patches: 'Patches',
  kits: 'Kits',
} as const
export type PatchLibraryTab = keyof typeof PATCH_LIBRARY_TABS

// not saved: the Patch Library opens on Patches
export const libraryUi = proxy({
  patchOn: false,
  patchTab: 'patches' as PatchLibraryTab,
  // the instrument library's row last reached: what the piano and Controller In play there
  heard: '',
})
