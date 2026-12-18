import { proxy } from 'valtio'

export const PATCH_LIBRARY_TABS = {
  patches: 'Patches',
  kits: 'Kits',
} as const
export type PatchLibraryTab = keyof typeof PATCH_LIBRARY_TABS

// the Patch Library popup: not saved, it opens on Patches
export const libraryUi = proxy({
  patchOn: false,
  patchTab: 'patches' as PatchLibraryTab,
})
