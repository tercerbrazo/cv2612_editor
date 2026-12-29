import * as zip from '@zip.js/zip.js'
import { BlobWriter, Uint8ArrayReader } from '@zip.js/zip.js'
import { state } from './context'
import { importInstrumentFiles } from './import-instruments'
import { downloadBlob, fileName } from './utils/download'
import { libraryDmpFiles } from './utils/libraryFiles'
import { INSTRUMENT_FILE_ACCEPT } from './utils/readInstrumentFile'
import {
  downloadRecallClip,
  instrumentRecallMessages,
} from './utils/recallClip'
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

export const exportInstrumentRecall = (inst: Instrument, name: string) =>
  downloadRecallClip(instrumentRecallMessages(inst), name, 'instrument')

export const exportLibrary = async () => {
  const zipWriter = new zip.ZipWriter(new BlobWriter('application/zip'))
  for (const { name, bytes } of libraryDmpFiles(Object.values(state.library)))
    await zipWriter.add(name, new Uint8ArrayReader(bytes))
  downloadBlob(await zipWriter.close(), 'library.zip')
}
