// the Patch and Instrument bars share these; the browser tests find buttons by the same strings
export const GLYPH = {
  rename: '✎',
  copy: '⧉',
  create: '✚',
  browse: '≡',
  grip: '⠿',
} as const

// what a dragged cell carries: its {sid, cid}
export const CELL_DRAG = 'application/x-cv2612-cell'

export const TITLE = {
  renamePatch: 'Rename the patch',
  copyPatch: 'Duplicate the patch',
  createPatch: 'New patch',
  backup:
    'Back up everything (every patch and the instrument library) to a .json file',
  restore: 'Restore a .json backup: replaces every patch and the library',
  renameInstrument: 'Rename the library instrument',
  renameFactory:
    'Rename: a factory instrument becomes your own copy under the new name',
  copyInstrument: 'Save as: these settings as a new library instrument',
  createInstrument: 'New instrument',
  exportInstruments:
    'Export the instrument library as .dmp files (DefleMask-compatible zip)',
  browse: 'Browse the instrument library',
  dragSound:
    'Drag this sound, unsaved edits included, onto a cell or onto the Instrument bar',
} as const
