import * as zip from '@zip.js/zip.js'
import { BlobWriter, Uint8ArrayReader } from '@zip.js/zip.js'
import { state } from './context'
import { importInstrumentFiles } from './import-instruments'
import { downloadBlob, fileName } from './utils/download'
import { INSTRUMENT_FILE_ACCEPT } from './utils/readInstrumentFile'
import { writeDmp } from './utils/writeDmp'

export const importInstruments = () => {
  const fileInput = document.createElement('input')
  fileInput.type = 'file'
  fileInput.accept = INSTRUMENT_FILE_ACCEPT
  fileInput.multiple = true
  fileInput.addEventListener(
    'change',
    () => fileInput.files && importInstrumentFiles(fileInput.files),
  )
  fileInput.click()
}

// the sound being edited, unsaved edits included, as one DefleMask file
export const exportInstrument = (inst: Instrument, name: string) =>
  downloadBlob(
    new Blob([new Uint8Array(writeDmp(inst))], {
      type: 'application/octet-stream',
    }),
    `${fileName(name, 'instrument')}.dmp`,
  )

export const exportLibrary = async () => {
  // create zip
  const zipWriter = new zip.ZipWriter(new BlobWriter('application/zip'))

  const indices = Object.values(state.library).map((i) => i.id)

  // zip.js chokes on duplicate names and '/'; one bad instrument name would
  // throw mid-export
  const used = new Set<string>()
  for (const index of indices) {
    const libEntry = state.library[index]
    const inst = libEntry.instrument
    const base = fileName(libEntry.name, 'instrument')
    let name = base
    for (let n = 2; used.has(name); n++) name = `${base} (${n})`
    used.add(name)
    const bytes = writeDmp(inst)

    // add file to zip
    await zipWriter.add(
      `${name}.dmp`,
      new Uint8ArrayReader(new Uint8Array(bytes)),
    )
  }

  // finalize zip
  const zipBlob = await zipWriter.close()

  downloadBlob(zipBlob, 'library.zip')
}
