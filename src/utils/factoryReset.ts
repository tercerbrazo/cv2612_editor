// "Reset to factory" over MIDI: the editor state a fresh EEPROM holds, synced and saved (context.tsx).
// No calibration command; cv2612_fw test/test_editor_reset.cpp replays the page's stream.
import { initialSettings } from './defaultSettings.ts'
import { FACTORY_SEEDS } from './factorySeeds.gen.ts'
import { ROUTING_BOTH } from './moduleIds.ts'
import { factoryId, SCENE_COUNT } from './persist.ts'
import { MAX_VOICES } from './playModes.gen.ts'

const clone = <T>(v: T): T => JSON.parse(JSON.stringify(v))

export function factoryPatch(
  library: Library,
  id: string,
  name: string,
): Patch {
  if (FACTORY_SEEDS.length !== SCENE_COUNT)
    throw new Error(
      `the firmware seeds ${FACTORY_SEEDS.length} scenes, the editor has ${SCENE_COUNT}`,
    )
  const scenes = FACTORY_SEEDS.map((seed) => ({
    lfo: 0,
    channels: Array.from({ length: MAX_VOICES }, (_, v) => {
      const want = typeof seed === 'string' ? seed : seed[v]
      const entry = library[factoryId(want)]
      if (!entry)
        throw new Error(
          `the factory seed "${want}" is not in the instrument library`,
        )
      return { ...clone(entry.instrument), origin: entry.id }
    }),
  }))
  return {
    id,
    name,
    routing: Array(MAX_VOICES).fill(ROUTING_BOTH),
    scenes,
  } as Patch
}

// the editor state the module holds after the reset
export function factoryState(state: State, id: string, name: string): State {
  return {
    ...state,
    settings: clone(initialSettings) as Settings,
    bindings: [[], [], []],
    patches: { ...state.patches, [id]: factoryPatch(state.library, id, name) },
    pid: id,
  }
}
