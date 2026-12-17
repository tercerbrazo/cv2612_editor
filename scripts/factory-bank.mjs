// src/instruments.json for the scripts: FACTORY_SOUNDS through the app's reader (name + sound),
// FACTORY_JSON raw, only for what the file itself carries (categories)
import { readFileSync } from 'node:fs'
import { factoryLibrary } from '../src/utils/persist.ts'

export const FACTORY_JSON = JSON.parse(
  readFileSync(new URL('../src/instruments.json', import.meta.url), 'utf8'),
)
export const FACTORY_SOUNDS = Object.values(factoryLibrary(FACTORY_JSON)).map(
  ({ name, instrument }) => ({ name, ...instrument }),
)
