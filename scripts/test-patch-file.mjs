// A patch file: what export writes, import refuses, and where its cells' sounds land.
import assert from 'node:assert/strict'
import { fileName } from '../src/utils/download.ts'
import {
  encodePatchFile,
  PATCH_FILE_KIND,
  placeOrigins,
  readPatchFile,
} from '../src/utils/patchFile.ts'
import {
  blankPatch,
  CURRENT_VERSION,
  factoryLibrary,
  INIT_INSTRUMENT_ID,
  PRE_SSG_VERSION,
} from '../src/utils/persist.ts'
import { readInstrumentFile } from '../src/utils/readInstrumentFile.ts'
import { FACTORY_SOUNDS } from './factory-bank.mjs'
import { SAMPLE_FILES } from './instrument-fixtures.mjs'

const bank = FACTORY_SOUNDS
const factory = factoryLibrary(bank)
const init = factory[INIT_INSTRUMENT_ID].instrument
const [piano] = Object.values(factory).filter(
  (e) => e.id !== INIT_INSTRUMENT_ID,
)
const mine = {
  id: 'u-1',
  name: 'My Bass',
  system: false,
  instrument: { ...init, al: 3 },
}
const library = { ...factory, [mine.id]: mine }

// A1 the factory piano with an edit, B2 and C5 my own sound, the rest Init
const patch = structuredClone(blankPatch(init, 'p-1', 'Live set'))
patch.scenes[0].channels[0] = {
  ...piano.instrument,
  fb: (piano.instrument.fb + 1) % 8,
  origin: piano.id,
}
patch.scenes[1].channels[1] = { ...mine.instrument, origin: mine.id }
patch.scenes[2].channels[4] = { ...mine.instrument, origin: mine.id }

const text = JSON.stringify(encodePatchFile(patch, library))
const read = readPatchFile(text, init)
assert.ok(read.ok, 'an exported patch reads back')
assert.deepEqual(read.file.patch, patch, 'the patch comes back exactly')
assert.deepEqual(
  Object.keys(read.file.sources).sort(),
  [INIT_INSTRUMENT_ID, mine.id, piano.id].sort(),
  'it carries the library sounds its cells came from, and only those',
)

// in this editor every origin is known: kept as is
const same = placeOrigins(
  read.file,
  (id) => id in library,
  () => assert.fail('nothing to place'),
)
assert.deepEqual(same, patch)

// in another editor without My Bass: placed once, by the file's sound; cells keep their own sound
const placed = []
const other = placeOrigins(
  read.file,
  (id) => id in factory,
  (name, inst) => {
    placed.push([name, inst])
    return 'u-new'
  },
)
assert.deepEqual(
  placed,
  [['My Bass', mine.instrument]],
  'one placement per unknown sound',
)
assert.equal(other.scenes[1].channels[1].origin, 'u-new')
assert.equal(
  other.scenes[0].channels[0].origin,
  piano.id,
  'factory origins stay',
)
assert.deepEqual(
  other.scenes.map((s) => s.channels.map(({ origin: _o, ...c }) => c)),
  patch.scenes.map((s) => s.channels.map(({ origin: _o, ...c }) => c)),
  'every cell keeps its sound, edits included',
)

// a cell whose sound the file does not carry falls back to Init's name
const bare = { ...read.file, sources: {} }
const orphan = placeOrigins(
  bare,
  () => false,
  () => assert.fail('no source to place'),
)
assert.equal(orphan.scenes[1].channels[1].origin, INIT_INSTRUMENT_ID)

// refused, each with its reason
const file = JSON.parse(text)
const refused = (t) => {
  const r = readPatchFile(typeof t === 'string' ? t : JSON.stringify(t), init)
  assert.equal(r.ok, false, `accepted: ${String(t).slice(0, 60)}`)
  return r.reason
}
assert.match(refused('{not json'), /Not a valid JSON/)
assert.match(refused({ ...file, kind: 'cv2612-backup' }), /Not a CV2612 patch/)
assert.match(
  refused({ version: CURRENT_VERSION, patches: {} }),
  /Not a CV2612 patch/,
  'a backup is not a patch',
)
assert.match(
  refused({ ...file, version: CURRENT_VERSION + 1 }),
  /editor version/,
)
// the version before SSG-EG still opens, every operator with it off
{
  const old = structuredClone(file)
  old.version = PRE_SSG_VERSION
  const strip = (inst) => {
    for (const o of inst.operators) delete o.ssg
  }
  for (const s of old.patch.scenes) for (const c of s.channels) strip(c)
  for (const s of Object.values(old.sources)) strip(s.instrument)
  const r = readPatchFile(JSON.stringify(old), init)
  assert.ok(r.ok, r.reason)
  assert.equal(r.file.version, CURRENT_VERSION)
  assert.ok(
    r.file.patch.scenes.every((s) =>
      s.channels.every((c) => c.operators.every((o) => o.ssg === 0)),
    ),
    'a pre-SSG patch file opens with SSG-EG off',
  )
  assert.match(
    refused({ ...old, version: PRE_SSG_VERSION - 1 }),
    /editor version/,
  )
}
const broken = [
  (f) => (f.patch.scenes[0].channels[0].operators[0].tl = '99'),
  (f) => f.patch.scenes.pop(),
  (f) => f.patch.routing.pop(),
  (f) => delete f.patch.name,
  (f) => (f.sources[mine.id].instrument.al = null),
  (f) => (f.sources = []),
]
for (const [i, breakIt] of broken.entries()) {
  const f = structuredClone(file)
  breakIt(f)
  assert.match(refused(f), /incomplete or corrupt/, `broken case ${i}`)
}
assert.equal(file.kind, PATCH_FILE_KIND)

// file names every OS accepts
assert.equal(fileName('Bass: 2?', 'x'), 'Bass- 2-')
assert.equal(fileName('a/b\\c*d"e<f>g|h', 'x'), 'a-b-c-d-e-f-g-h')
assert.equal(fileName('tab\there\u007f', 'x'), 'tab-here-')
assert.equal(fileName('  ends with dots.. ', 'x'), 'ends with dots')
assert.equal(fileName('...', 'patch'), 'patch')
assert.equal(fileName('', 'instrument'), 'instrument')

// one sample per import format reads, so the browser's round trip starts from valid files
for (const [ext, bytes] of Object.entries(SAMPLE_FILES))
  assert.ok(
    readInstrumentFile(`sample.${ext}`, bytes),
    `the .${ext} sample reads`,
  )

console.log(
  'patch file: round trip, origins placed once, 10 refusals, file names, samples',
)
