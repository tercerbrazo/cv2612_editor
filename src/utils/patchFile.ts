import { NAME_RULE, nameOf } from './names.ts'
import {
  CURRENT_VERSION,
  INIT_INSTRUMENT_ID,
  isPatchShape,
  isSourceShape,
  PRE_SSG_VERSION,
  withSsgOff,
} from './persist.ts'

export const PATCH_FILE_KIND = 'cv2612-patch'

type Source = { name: string; instrument: Instrument }
export type PatchFile = {
  kind: typeof PATCH_FILE_KIND
  version: number
  patch: Patch
  // the library sounds its cells came from, so another editor can name them
  sources: Record<string, Source>
}

export const encodePatchFile = (patch: Patch, library: Library): PatchFile => {
  const ids = new Set(
    patch.scenes.flatMap((s) => s.channels.map((c) => c.origin)),
  )
  const sources = Object.fromEntries(
    [...ids]
      .filter((id) => id in library)
      .map((id) => [
        id,
        { name: library[id].name, instrument: library[id].instrument },
      ]),
  )
  return { kind: PATCH_FILE_KIND, version: CURRENT_VERSION, patch, sources }
}

const isRecord = (v: unknown): v is Record<string, unknown> =>
  !!v && typeof v === 'object' && !Array.isArray(v)

export function readPatchFile(
  text: string,
  init: Instrument,
): { ok: true; file: PatchFile } | { ok: false; reason: string } {
  let v: unknown
  try {
    v = JSON.parse(text)
  } catch {
    return { ok: false, reason: 'Not a valid JSON file.' }
  }
  if (!isRecord(v) || v.kind !== PATCH_FILE_KIND)
    return { ok: false, reason: 'Not a CV2612 patch file.' }
  if (v.version === PRE_SSG_VERSION)
    v = { ...withSsgOff(v), version: CURRENT_VERSION }
  if (!isRecord(v) || v.version !== CURRENT_VERSION)
    return {
      ok: false,
      reason: `Saved by editor version ${String((v as { version?: unknown }).version)}; this one reads ${CURRENT_VERSION}.`,
    }
  if (
    !isPatchShape(v.patch, init) ||
    !isRecord(v.sources) ||
    !Object.values(v.sources).every((s) => isSourceShape(s, init))
  )
    return { ok: false, reason: 'The patch file is incomplete or corrupt.' }
  const file = v as PatchFile
  const names = [
    file.patch.name,
    ...Object.values(file.sources).map((s) => s.name),
  ]
  if (names.some((n) => nameOf(n) === null))
    return {
      ok: false,
      reason: `The patch file holds a blank name (${NAME_RULE}).`,
    }
  return { ok: true, file }
}

// each cell's origin in this library: kept when known, else the file's sound placed
// by `place` (reused or added), else Init; the cells' own sound is never changed
export function placeOrigins(
  file: PatchFile,
  known: (id: string) => boolean,
  place: (name: string, inst: Instrument) => string,
): Patch {
  const origin = originPlacer(file.sources, known, place)
  return {
    ...file.patch,
    scenes: file.patch.scenes.map((s) => ({
      ...s,
      channels: s.channels.map((c) => ({ ...c, origin: origin(c.origin) })),
    })) as Patch['scenes'],
  }
}

// each origin placed once, however many cells point at it
export function originPlacer(
  sources: Record<string, Source>,
  known: (id: string) => boolean,
  place: (name: string, inst: Instrument) => string,
): (id: string) => string {
  const placed = new Map<string, string>()
  return (id) => {
    if (known(id)) return id
    if (!placed.has(id)) {
      const src = sources[id]
      placed.set(id, src ? place(src.name, src.instrument) : INIT_INSTRUMENT_ID)
    }
    return placed.get(id) as string
  }
}
