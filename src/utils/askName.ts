// The only module that asks for a name (biome noRestrictedGlobals): the answer obeys the name rule or is none.
import { type Name, nameOf } from './names.ts'

export const cleanName = (raw: string | null): Name | null =>
  raw === null ? null : nameOf(raw)

export const askName = (label: string, current?: string): Name | null =>
  cleanName(prompt(label, current))
