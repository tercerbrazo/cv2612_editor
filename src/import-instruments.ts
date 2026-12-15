import { addSharedInstrument, state } from './context'
import { say } from './share-notice'
import { readInstrumentFile } from './utils/readInstrumentFile'
import { parseInstrumentLink } from './utils/shareLink'

// Files and pasted links land in the library the same way: an identical instrument is reused.
export async function importInstrumentFiles(files: Iterable<File>): Promise<string[]> {
  const ids: string[] = []
  for (const file of files) {
    try {
      const { name, instrument } = readInstrumentFile(file.name, new Uint8Array(await file.arrayBuffer()))
      ids.push(addSharedInstrument(name, instrument).id)
    } catch (e) {
      say((e as Error).message, true)
    }
  }
  if (ids.length) say(`Imported: ${ids.map((id) => state.library[id].name).join(', ')}`)
  return ids
}

export function importInstrumentLink(text: string): string | null {
  try {
    const { name, instrument } = parseInstrumentLink(text)
    const id = addSharedInstrument(name, structuredClone(instrument)).id
    say(`Imported: ${state.library[id].name}`)
    return id
  } catch (e) {
    say(`Not a valid instrument link: ${(e as Error).message}`, true)
    return null
  }
}
