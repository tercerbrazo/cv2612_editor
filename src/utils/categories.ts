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
export type CategoryFilter = typeof ALL_CATEGORIES | Category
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
  CATEGORIES.includes(c as Category) ? (c as Category) : ALL_CATEGORIES

// ALL, then the categories something is in, in CATEGORIES order
export const presentCategories = <T>(
  entries: readonly T[],
  categoryOf: (e: T) => Category | null,
): CategoryFilter[] => {
  const used = new Set(entries.map(categoryOf))
  return [ALL_CATEGORIES, ...CATEGORIES.filter((c) => used.has(c))]
}

// an instrument <select>'s last group
export const YOUR_INSTRUMENTS = 'Your instruments'

// the uncategorized first, then CATEGORIES order; no empty group
export const groupByCategory = <T>(
  entries: readonly T[],
  categoryOf: (e: T) => Category | null,
): { category: Category | null; entries: T[] }[] =>
  [null, ...CATEGORIES]
    .map((category) => ({
      category,
      entries: entries.filter((e) => categoryOf(e) === category),
    }))
    .filter((g) => g.entries.length > 0)

// the instrument browser's tabs, by their saved key
export const BROWSER_TABS = {
  instruments: 'Instruments',
  kits: 'Kits',
  patch: 'Copy from Patch',
} as const
export type BrowserTab = keyof typeof BROWSER_TABS
// the kits' Category entry in preview builds, before they had their own tab
const SAVED_SCENES_FILTER = 'SCENES'

// a saved tab and filter as the browser opens them: 'library' is Instruments, SCENES is Kits
export const toBrowserView = (
  type: unknown,
  category: unknown,
): { browserType: BrowserTab; browserCategory: CategoryFilter } => ({
  browserType:
    category === SAVED_SCENES_FILTER
      ? 'kits'
      : typeof type === 'string' && Object.hasOwn(BROWSER_TABS, type)
        ? (type as BrowserTab)
        : 'instruments',
  browserCategory: toCategoryFilter(category),
})
