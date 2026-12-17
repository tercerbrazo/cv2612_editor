// the library's Category filter; a factory entry in src/instruments.json names one, or none
export const CATEGORIES = [
  'ARP',
  'BASS',
  'BELL',
  'BRASS',
  'DRONE',
  'DRUM',
  'KEYS',
  'LEAD',
  'METAL',
  'NOISE',
  'ORG',
  'PAD',
  'PLUCK',
  'SFX',
  'STR',
  'USER',
] as const
export type Category = (typeof CATEGORIES)[number]
export const ALL_CATEGORIES = 'ALL'
// not instruments: the scene and patch presets of src/scenePresets.json
export const SCENES_FILTER = 'SCENES'
export type CategoryFilter =
  | typeof ALL_CATEGORIES
  | Category
  | typeof SCENES_FILTER
// what the user made or imported; never written in the factory file
export const USER_CATEGORY: Category = 'USER'

const isCategory = (c: unknown): c is Category =>
  CATEGORIES.includes(c as Category) && c !== USER_CATEGORY

// the factory file's category field: absent is none; anything not in the list stops the build's tests
export function factoryCategory(name: string, c: unknown): Category | null {
  if (c === undefined) return null
  if (!isCategory(c))
    throw new Error(
      `src/instruments.json: ${name} has category ${JSON.stringify(c)}, not one of ${CATEGORIES.filter((k) => k !== USER_CATEGORY).join(' ')}`,
    )
  return c
}

// a saved filter from before categories existed ('') or a renamed one shows everything
export const toCategoryFilter = (c: unknown): CategoryFilter =>
  c === SCENES_FILTER
    ? SCENES_FILTER
    : CATEGORIES.includes(c as Category)
      ? (c as Category)
      : ALL_CATEGORIES
