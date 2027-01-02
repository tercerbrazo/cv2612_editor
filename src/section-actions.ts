// what a dragged cell carries: its {sid, cid}
export const CELL_DRAG = 'application/x-cv2612-cell'

const LIVE_SENTENCE =
  'The editor picks the scene. Turning the PATCH knob hands it back to the module.'

// the Patch and Instrument bars share these; the browser tests find buttons by the same strings
export const TITLE = {
  save: 'Save the edits into the library instrument (a factory one is never overwritten: use save as)',
  renamePatch: 'Rename the patch',
  copyPatch: 'Duplicate the patch',
  createPatch: 'New patch',
  deletePatch: 'Delete this patch (the last one stays)',
  exportPatch: 'Export this patch to a .json file',
  importPatch: 'Import a patch .json file as a new patch',
  recallPatch:
    'DAW clip: a .mid of the CCs that load this patch into the module. Put it at the start of a song; it does not save into the module',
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
  seqOneVoicePerStep:
    'Set SEQ: one voice per step (voice 1 on step 1 to voice 6 on step 6, 6 steps). Changes the sequence of the whole module, every patch; the play mode stays as it is',
  renameInstrument: 'Rename the library instrument',
  renameFactory:
    'Rename: a factory instrument becomes your own copy under the new name',
  copyInstrument: 'Save as: these settings as a new library instrument',
  browse:
    'Instrument library: browse and audition sounds, and rename, duplicate, export, share and import them',
  patchLibrary:
    'Patch library: switch patches, start one from a kit, and rename, duplicate, export, share, delete, create and import them',
  loadInstrument:
    'The selected cells play this instrument; Enter does it too, and a double click also closes the library',
  openPatch: 'Play and edit this patch, and close the library',
  copyLibraryEntry: 'Duplicate: a copy of this instrument under a new name',
  recallInstrument:
    'DAW clip: a .mid of the CCs that load this sound on all six voices of the four scenes. Put it at the start of a song; it does not save into the module',
  exportLibraryEntry:
    'Export this library instrument as a .dmp file (DefleMask)',
  live: "Live: each cell you pick sends its scene (A–D) to the module, so you hear what you're editing. ▶ = last scene sent; if you turn the PATCH knob the module follows the knob until you pick a cell or a letter again. Switching Live off hands W back to the knob.",
  liveBadge: LIVE_SENTENCE,
  liveOn: `Live on: ${LIVE_SENTENCE}`,
  liveNoOut: 'Live needs a MIDI Out: pick one in the MIDI bar',
  revert: 'Discard the edits: back to the library instrument',
  dragSound:
    'Drag to copy this sound, unsaved edits included, onto a cell, a scene letter or the Instrument bar',
  voice: (n: number) =>
    `Voice ${n}: double-click to select it in the four scenes, ctrl to add`,
  scene: (letter: string, out: boolean, live: boolean) =>
    `Scene ${letter}: ${!out ? 'pick a MIDI Out to play it on the module' : live ? 'click to play it on the module (the selection stays); ▶ = last scene sent, the PATCH knob overrides it until you pick again' : 'switch Live on to hear it on the module'}; double-click to select its six voices, ctrl to add; drop a sound here to put it in all six`,
} as const
