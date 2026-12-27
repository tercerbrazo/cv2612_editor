import { importPatchFile, state } from './context'
import { say, sayPatchAdded } from './share-notice'
import { downloadBlob, fileName } from './utils/download'
import { encodePatchFile, readPatchFile } from './utils/patchFile'
import { INIT_INSTRUMENT_ID } from './utils/persist'
import { pickTextFile } from './utils/pickFile'
import { downloadRecallClip, patchRecallMessages } from './utils/recallClip'

export const exportPatch = (pid = state.pid) => {
  const patch = state.patches[pid]
  downloadBlob(
    new Blob([JSON.stringify(encodePatchFile(patch, state.library))], {
      type: 'application/json',
    }),
    `${fileName(patch.name, 'patch')}.json`,
  )
}

export const exportPatchRecall = (pid = state.pid) => {
  const patch = state.patches[pid]
  downloadRecallClip(patchRecallMessages(patch), patch.name, 'patch')
}

export const importPatch = () =>
  pickTextFile('.json', (text, name) => {
    const read = readPatchFile(
      text,
      state.library[INIT_INSTRUMENT_ID].instrument,
    )
    if (!read.ok) {
      say(`${name}: ${read.reason}`, true)
      return
    }
    sayPatchAdded(importPatchFile(read.file))
  })
