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
  sharePatch:
    'Copy a share link to this patch: its scenes, routing and instruments. Double-click a scene letter first to link that scene alone',
  shareScene: (letter: string) =>
    `Copy a share link to scene ${letter}: its six instruments, unsaved edits included, and its LFO. Select anything else to link the whole patch`,
  exportInstrument:
    'Export the sound being edited, unsaved edits included, as a .dmp file (DefleMask)',
  shareInstrument:
    'Copy a share link to the sound being edited, unsaved edits included',
  shareLibraryEntry: 'Copy share link',
  exportLibrary: 'Export the whole library as .dmp files in a .zip',
  renameInstrument: 'Rename the library instrument',
  renameFactory:
    'Rename: a factory instrument becomes your own copy under the new name',
  copyInstrument: 'Save as: these settings as a new library instrument',
  createInstrument: 'New instrument',
  browse: 'Browse the instrument library',
  live: "Live: when you select a cell, the module jumps to that cell's scene (A–D), so you hear what you're editing. Turning the W knob takes back control; switching Live off hands it back.",
  liveNoOut: 'Live needs a MIDI Out: pick one in the MIDI bar',
  revert: 'Discard the edits: back to the library instrument',
  dragSound:
    'Drag this sound, unsaved edits included, onto a cell, a scene letter or the Instrument bar',
  voice: (n: number) =>
    `Voice ${n}: double-click to select it in the four scenes, ctrl to add`,
  scene: (letter: string, out: boolean, live: boolean) =>
    `Scene ${letter}: ${!out ? 'pick a MIDI Out to play it on the module' : live ? 'click to play it on the module (the selection stays)' : 'switch Live on to hear it on the module'}; double-click to select its six voices, ctrl to add; drop a sound here to put it in all six`,
} as const
