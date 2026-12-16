import { deepClone } from 'valtio/utils'
import { addSharedInstrument, state } from './context'
import { say } from './share-notice'
import { readInstrumentFile } from './utils/readInstrumentFile'
import { parseInstrumentLink } from './utils/shareLink'

// Files and pasted links land in the library the same way: an entry with the same name and sound is reused.
// a file that lost something on the way in shows as a warning, with every detail
const report = (added: string[], reused: string[], notes: string[] = []) =>
  say(
    [
      added.length && `Imported: ${added.join(', ')}`,
      reused.length && `already in your library: ${reused.join(', ')}`,
      notes.length && `but check:\n${notes.join('\n')}`,
    ]
      .filter(Boolean)
      .join('; '),
    notes.length > 0,
  )

export async function importInstrumentFiles(
  files: Iterable<File>,
): Promise<string[]> {
  const ids: string[] = []
  const added: string[] = []
  const reused: string[] = []
  const notes: string[] = []
  for (const file of files) {
    try {
      const {
        name,
        instrument,
        notes: lost,
      } = readInstrumentFile(
        file.name,
        new Uint8Array(await file.arrayBuffer()),
      )
      notes.push(...lost.map((n) => `${file.name}: ${n}`))
      const r = addSharedInstrument(name, instrument)
      ids.push(r.id)
      ;(r.reused ? reused : added).push(state.library[r.id].name)
    } catch (e) {
      say((e as Error).message, true)
    }
  }
  if (ids.length) report(added, reused, notes)
  return ids
}

export function importInstrumentLink(text: string): string | null {
  try {
    const { name, instrument } = parseInstrumentLink(text)
    const { id, reused } = addSharedInstrument(name, deepClone(instrument))
    report(
      reused ? [] : [state.library[id].name],
      reused ? [state.library[id].name] : [],
    )
    return id
  } catch (e) {
    say(`Not a valid instrument link: ${(e as Error).message}`, true)
    return null
  }
}
