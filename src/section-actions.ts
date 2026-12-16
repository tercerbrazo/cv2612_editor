// what a dragged cell carries: its {sid, cid}
export const CELL_DRAG = 'application/x-cv2612-cell'

// the Patch and Instrument bars share these; the browser tests find buttons by the same strings
export const TITLE = {
  save: 'Save the edits into the library instrument (a factory one is never overwritten: use save as)',
  renamePatch: 'Rename the patch',
  copyPatch: 'Duplicate the patch',
  createPatch: 'New patch',
  exportPatch: 'Export this patch to a .json file',
  importPatch: 'Import a patch .json file as a new patch',
  exportInstrument:
    'Export the sound being edited, unsaved edits included, as a .dmp file (DefleMask)',
  exportLibrary: 'Export the whole library as .dmp files in a .zip',
  renameInstrument: 'Rename the library instrument',
  renameFactory:
    'Rename: a factory instrument becomes your own copy under the new name',
  copyInstrument: 'Save as: these settings as a new library instrument',
  createInstrument: 'New instrument',
  browse: 'Browse the instrument library',
  follow:
    "Follow: when you select a cell, the module jumps to that cell's scene (A–D), so you hear what you're editing. Turning the W knob takes back control.",
  followNoOut: 'Follow needs a MIDI Out: pick one in the MIDI bar',
  revert: 'Discard the edits: back to the library instrument',
  dragSound:
    'Drag this sound, unsaved edits included, onto a cell or onto the Instrument bar',
} as const
