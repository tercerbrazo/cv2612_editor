import { readDmp } from './readDmp.ts'
import { readFui } from './readFui.ts'
import { readTfi } from './readTfi.ts'
import { readVGI } from './readVgi.ts'

const READERS: Record<string, (data: Uint8Array) => Instrument | null> = {
  dmp: readDmp,
  fui: readFui,
  tfi: readTfi,
  vgi: readVGI,
}

export const INSTRUMENT_FILE_ACCEPT = Object.keys(READERS)
  .map((ext) => `.${ext}`)
  .join(',')

// throws with the reason, so a rejected file is reported instead of dropped
export function readInstrumentFile(fileName: string, data: Uint8Array): { name: string; instrument: Instrument } {
  const dot = fileName.lastIndexOf('.')
  const ext = dot < 0 ? '' : fileName.slice(dot + 1).toLowerCase()
  const read = READERS[ext]
  if (!read) throw new Error(`${fileName}: not an instrument file (${INSTRUMENT_FILE_ACCEPT})`)
  const instrument = read(data)
  if (!instrument) throw new Error(`${fileName}: not a valid .${ext} instrument`)
  return { name: fileName.slice(0, dot), instrument }
}
