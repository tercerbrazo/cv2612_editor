// The only module that asks for a name (biome noRestrictedGlobals): a blank or padded answer never becomes one.

export const cleanName = (raw: string | null): string | null =>
  raw?.trim() || null

export const askName = (label: string, current?: string): string | null =>
  cleanName(prompt(label, current))
