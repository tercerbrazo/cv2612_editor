import { fileName } from './download.ts'
import { writeDmp } from './writeDmp.ts'

// one .dmp per instrument for the library .zip; names unique ignoring case, as Windows and
// macOS extract them (zip.js also refuses a repeated name)
export function libraryDmpFiles(
  entries: readonly { name: string; instrument: Instrument }[],
): { name: string; bytes: Uint8Array }[] {
  const used = new Set<string>()
  return entries.map(({ name, instrument }) => {
    const base = fileName(name, 'instrument')
    let unique = base
    for (let n = 2; used.has(unique.toLowerCase()); n++)
      unique = `${base} (${n})`
    used.add(unique.toLowerCase())
    return {
      name: `${unique}.dmp`,
      bytes: Uint8Array.from(writeDmp(instrument)),
    }
  })
}
