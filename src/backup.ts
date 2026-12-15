import { loadBackup, state } from './context'
import { downloadBlob } from './utils/download'

// the whole editor (patches + library) to and from one .json file
export const restoreBackup = () => {
  const fileInput = document.createElement('input')
  fileInput.type = 'file'
  fileInput.accept = '.json'

  fileInput.addEventListener('change', (event) => {
    const target = event.target as HTMLInputElement

    const file = target.files?.[0]

    if (file) {
      const reader = new FileReader()

      reader.onload = (e) => {
        // loadBackup reloads on success; a returned string is the failure reason
        const err = loadBackup(e.target?.result as string)
        if (err) {
          console.error('Load Backup:', err)
          alert(err)
        }
      }

      reader.readAsText(file)
    }
  })

  fileInput.click()
}

export const downloadBackup = () =>
  downloadBlob(
    new Blob([JSON.stringify(state)], { type: 'application/json' }),
    `backup-${new Date().toISOString().slice(0, 10)}.json`,
  )
