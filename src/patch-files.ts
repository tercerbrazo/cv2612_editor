import { importPatchFile, state } from './context'
import { say } from './share-notice'
import { downloadBlob, fileName } from './utils/download'
import { encodePatchFile, readPatchFile } from './utils/patchFile'
import { INIT_INSTRUMENT_ID } from './utils/persist'
import { pickTextFile } from './utils/pickFile'

export const exportPatch = () => {
  const patch = state.patches[state.pid]
  downloadBlob(
    new Blob([JSON.stringify(encodePatchFile(patch, state.library))], {
      type: 'application/json',
    }),
    `${fileName(patch.name, 'patch')}.json`,
  )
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
    const { patch, added } = importPatchFile(read.file)
    say(
      [
        `Imported patch: ${patch}`,
        added.length && `added to your library: ${added.join(', ')}`,
      ]
        .filter(Boolean)
        .join('; '),
    )
  })
