// Scene presets (six library instruments, one per voice) and patch presets (a scene preset per scene),
// read from src/scenePresets.json by factory instrument name.
import { NUM_VOICES } from '../monitor/frames.ts'
import { ROUTING_BOTH } from './moduleIds.ts'
import { factoryId, SCENE_COUNT } from './persist.ts'

export type ScenePreset = { name: string; voices: readonly string[] }
export type PatchPreset = { name: string; scenes: readonly string[] }
export type PresetFile = {
  scenes: readonly ScenePreset[]
  patches: readonly PatchPreset[]
}

// every reason the file can't be used as is; [] when it can
export function presetProblems(file: PresetFile, library: Library): string[] {
  const problems: string[] = []
  const dupes = (names: string[], what: string) => {
    for (const n of new Set(names.filter((n, i) => names.indexOf(n) !== i)))
      problems.push(`${what} "${n}" is named twice`)
  }
  dupes(
    file.scenes.map((s) => s.name),
    'scene preset',
  )
  dupes(
    file.patches.map((p) => p.name),
    'patch preset',
  )
  for (const s of file.scenes) {
    if (s.voices.length !== NUM_VOICES)
      problems.push(
        `scene preset "${s.name}" has ${s.voices.length} voices, not ${NUM_VOICES}`,
      )
    for (const v of s.voices)
      if (!library[factoryId(v)]?.system)
        problems.push(
          `scene preset "${s.name}" names "${v}", not a factory instrument`,
        )
  }
  for (const p of file.patches) {
    if (p.scenes.length !== SCENE_COUNT)
      problems.push(
        `patch preset "${p.name}" has ${p.scenes.length} scenes, not ${SCENE_COUNT}`,
      )
    for (const s of p.scenes)
      if (!file.scenes.some((x) => x.name === s))
        problems.push(
          `patch preset "${p.name}" names "${s}", not a scene preset`,
        )
  }
  return problems
}

const scenePreset = (file: PresetFile, name: string): ScenePreset => {
  const preset = file.scenes.find((s) => s.name === name)
  if (!preset) throw new Error(`no scene preset "${name}"`)
  return preset
}

// the six cells a scene preset puts in a scene; throws rather than fall back to Init
export function presetChannels(
  file: PresetFile,
  name: string,
  library: Library,
): Channel[] {
  return scenePreset(file, name).voices.map((v) => {
    const entry = library[factoryId(v)]
    if (!entry?.system)
      throw new Error(`scene preset "${name}": "${v}" is not in the library`)
    return { ...JSON.parse(JSON.stringify(entry.instrument)), origin: entry.id }
  })
}

export function presetPatch(
  file: PresetFile,
  name: string,
  library: Library,
  id: string,
  patchName: string,
): Patch {
  const preset = file.patches.find((p) => p.name === name)
  if (!preset) throw new Error(`no patch preset "${name}"`)
  return {
    id,
    name: patchName,
    routing: Array(NUM_VOICES).fill(ROUTING_BOTH),
    scenes: preset.scenes.map((s) => ({
      lfo: 0,
      channels: presetChannels(file, s, library),
    })),
  } as Patch
}
