import { loadBackup, state } from './context'
import { say } from './share-notice'
import { downloadBlob } from './utils/download'
import { localDate } from './utils/localDate'
import { pickTextFile } from './utils/pickFile'

// the whole editor (patches + library) to and from one .json file
export const restoreBackup = () =>
  pickTextFile('.json', (text, name) => {
    // loadBackup reloads on success; a returned string is the failure reason
    const err = loadBackup(text)
    if (err) say(`${name}: ${err}`, true)
  })

export const downloadBackup = () =>
  downloadBlob(
    new Blob([JSON.stringify(state)], { type: 'application/json' }),
    `backup-${localDate(new Date())}.json`,
  )
