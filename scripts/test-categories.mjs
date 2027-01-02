// The library's Category filter: what src/instruments.json says, read by the app's one reader.
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { BANK_LR } from '../src/flasher/bank.ts'
import {
  CATEGORIES,
  factoryCategory,
  groupByCategory,
  presentCategories,
  toBrowserView,
  toCategoryFilter,
  USER_CATEGORY,
} from '../src/utils/categories.ts'
import { encodeChannel } from '../src/utils/channelBytes.ts'
import {
  factoryCategories,
  factoryId,
  factoryLibrary,
  INIT_INSTRUMENT_ID,
} from '../src/utils/persist.ts'
import { encodeInstrumentLink } from '../src/utils/shareLink.ts'
import { FACTORY_JSON } from './factory-bank.mjs'

let checks = 0
const ok = (label) => {
  checks++
  console.log(`ok - ${label}`)
}

// by 1-based position in the file; Init (1) has none
const BY_POSITION = {
  LEAD: [3, 4, 7, 8, 17, 23, 24, 28, 32, 33, 37],
  BASS: [21, 22, 27, 34, 35, 38, 42, 43],
  BELL: [5, 6, 10, 11, 12, 41],
  KEYS: [18, 19, 20, 26],
  ORG: [13, 14, 15],
  BRASS: [9, 39, 40],
  STR: [29, 30, 31],
  PAD: [2, 36],
  PLUCK: [16, 25],
}
// the community patches, appended after the original 43
const COMMUNITY = [
  'DRUM',
  'LEAD',
  'BASS',
  'BELL',
  'PAD',
  'PLUCK',
  'DRONE',
  'METAL',
  'SFX',
]
COMMUNITY.forEach((c, k) => {
  BY_POSITION[c] = [
    ...(BY_POSITION[c] ?? []),
    44 + 3 * k,
    45 + 3 * k,
    46 + 3 * k,
  ]
})
{
  assert.equal(FACTORY_JSON.length, 70, 'the factory file has 70 entries')
  const counts = {}
  FACTORY_JSON.forEach((e, i) => {
    const c = factoryCategory(e.name, e.category)
    const want = Object.entries(BY_POSITION).find(([, at]) =>
      at.includes(i + 1),
    )?.[0]
    assert.equal(c, want ?? null, `${i + 1} ${e.name}: category ${c}`)
    counts[c ?? 'none'] = (counts[c ?? 'none'] ?? 0) + 1
  })
  assert.deepEqual(counts, {
    none: 1,
    PAD: 5,
    LEAD: 14,
    BELL: 9,
    BRASS: 3,
    ORG: 3,
    PLUCK: 5,
    KEYS: 4,
    BASS: 11,
    STR: 3,
    DRUM: 3,
    DRONE: 3,
    METAL: 3,
    SFX: 3,
  })
  assert.equal(
    Object.values(counts).reduce((a, b) => a + b),
    70,
    'every entry counted once',
  )
  const byId = factoryCategories(FACTORY_JSON)
  assert.equal(byId[INIT_INSTRUMENT_ID], undefined, 'Init has no category')
  assert.equal(
    Object.values(byId).filter((c) => c === 'BASS').length,
    11,
    'BASS lists exactly 11 factory instruments',
  )
  ok(
    `70 factory entries: 69 in 13 categories (BASS ${counts.BASS}, LEAD ${counts.LEAD}), Init in none`,
  )
}

{
  const one = (category) => [{ ...FACTORY_JSON[1], category }]
  for (const bad of ['LEADS', 'lead', '', 7, USER_CATEGORY])
    assert.throws(
      () => factoryLibrary(one(bad)),
      /src\/instruments\.json: 2OP Pads has category/,
      `${JSON.stringify(bad)} is refused in the factory file`,
    )
  for (const c of CATEGORIES.filter((c) => c !== USER_CATEGORY))
    assert.doesNotThrow(() => factoryLibrary(one(c)))
  for (const stale of ['', 'nope', 'ALL', undefined, null, {}, ['nope']])
    assert.deepEqual(toCategoryFilter(stale), [])
  assert.deepEqual(toCategoryFilter('BASS'), ['BASS'], 'an older save')
  assert.deepEqual(
    toCategoryFilter(['LEAD', 'nope', 'BASS', 'BASS']),
    ['BASS', 'LEAD'],
    'the known ones, once each',
  )
  ok(
    'an unknown category, or USER, stops the factory file from loading; a stale saved filter shows ALL',
  )
}

// the pickers' groups, derived here from the file: the uncategorized first, then CATEGORIES order
{
  const lib = Object.values(factoryLibrary(FACTORY_JSON))
  const cats = factoryCategories(FACTORY_JSON)
  const of = (e) => cats[e.id] ?? null
  const want = []
  for (const c of [null, ...CATEGORIES]) {
    const names = FACTORY_JSON.filter((e) => (e.category ?? null) === c).map(
      (e) => e.name,
    )
    if (names.length) want.push([c, names])
  }
  const got = groupByCategory(lib, of).map((g) => [
    g.category,
    g.entries.map((e) => e.name),
  ])
  assert.deepEqual(got, want)
  assert.equal(got[0][0], null, 'the uncategorized lead, untitled')
  assert.equal(
    got.flatMap(([, n]) => n).length,
    FACTORY_JSON.length,
    'every factory entry in exactly one group',
  )
  const present = presentCategories(lib, of)
  assert.deepEqual(
    present,
    want.slice(1).map(([c]) => c),
  )
  for (const empty of ['ARP', 'NOISE', USER_CATEGORY])
    assert.ok(!present.includes(empty), `${empty} has nothing: not offered`)
  assert.ok(
    presentCategories([...lib, { system: false }], (e) =>
      e.system ? of(e) : USER_CATEGORY,
    ).includes(USER_CATEGORY),
    'USER offered once the user has an instrument',
  )
  ok(
    `the pickers group the factory in ${got.length} groups (${got.map(([c, n]) => `${c ?? 'untitled'} ${n.length}`).join(', ')}); the library offers ${present.length} non-empty categories`,
  )
}

{
  const sass = readFileSync(
    new URL('../src/styles.sass', import.meta.url),
    'utf8',
  )
  assert.match(
    sass,
    new RegExp(`^\\$categories: ${CATEGORIES.length}$`, 'm'),
    'styles.sass draws a colour for each category',
  )
}

{
  assert.deepEqual(toBrowserView(undefined, undefined), {
    browserType: 'instruments',
    browserCategory: [],
  })
  assert.deepEqual(toBrowserView('library', 'BASS'), {
    browserType: 'instruments',
    browserCategory: ['BASS'],
  })
  assert.deepEqual(toBrowserView('patch', 'LEAD').browserType, 'instruments')
  assert.deepEqual(toBrowserView('toString', '').browserType, 'instruments')
  ok(
    'a saved browser tab: Kits stays, anything else, the old patch tab too, is Instruments',
  )
}

// the category is library metadata: no sound, link or bank byte carries it
{
  const lib = factoryLibrary(FACTORY_JSON)
  assert.ok(
    Object.values(lib).every((e) => !('category' in e.instrument)),
    'a factory sound carries its category',
  )
  const h = createHash('sha256')
  const first = Object.values(lib).slice(0, 43)
  assert.deepEqual(
    first.map((e) => e.name),
    FACTORY_JSON.slice(0, 43).map((e) => e.name),
    'the original 43 keep their places, in file order',
  )
  for (const e of first) {
    h.update(encodeInstrumentLink(e.name, e.instrument))
    h.update(Buffer.from(encodeChannel(e.instrument, BANK_LR)))
  }
  // the 43 factory links and bank bytes before the category field existed
  assert.equal(
    h.digest('hex'),
    '73fab7445ec8d89bdc0f69cd9350d6a13615a832fc681d952be0fbf8e3419727',
    'adding categories changed a factory share link or bank image byte',
  )
  assert.equal(factoryId(FACTORY_JSON[0].name), INIT_INSTRUMENT_ID)
  ok('factory share links and bank bytes are byte for byte what they were')
}

// no two factory entries share a name or an id, whatever the case
{
  const lib = factoryLibrary(FACTORY_JSON)
  assert.equal(
    Object.keys(lib).length,
    FACTORY_JSON.length,
    'two entries share an id',
  )
  const folded = FACTORY_JSON.map((e) => e.name.toLowerCase())
  assert.equal(new Set(folded).size, folded.length, 'two entries share a name')
  ok(`${FACTORY_JSON.length} factory names and ids, all distinct`)
}

// scripts read the factory file only through factory-bank.mjs, which strips the metadata
{
  const files = readdirSync('scripts').filter((f) => /\.m?js$/.test(f))
  assert.ok(files.length > 30, `read ${files.length} scripts`)
  const raw = files.filter(
    (f) =>
      f !== 'factory-bank.mjs' &&
      /['"`](\.\.\/)?src\/instruments\.json['"`]/.test(
        readFileSync(join('scripts', f), 'utf8'),
      ),
  )
  assert.deepEqual(
    raw,
    [],
    'a script reads src/instruments.json itself: use FACTORY_SOUNDS from factory-bank.mjs',
  )
  ok(`${files.length} scripts read the factory file through factory-bank.mjs`)
}

console.log(`${checks} categories checks passed`)
