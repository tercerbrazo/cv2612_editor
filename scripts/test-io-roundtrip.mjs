// Instruments that came in through every file format and link, out and back in through every
// way the editor has: .dmp, the library .zip, instrument and patch links, patch file, backup.
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import * as zip from '@zip.js/zip.js'
import { libraryDmpFiles } from '../src/utils/libraryFiles.ts'
import {
  encodePatchFile,
  placeOrigins,
  readPatchFile,
} from '../src/utils/patchFile.ts'
import {
  CURRENT_VERSION,
  INIT_INSTRUMENT_ID,
  restoreState,
} from '../src/utils/persist.ts'
import { readInstrumentFile } from '../src/utils/readInstrumentFile.ts'
import {
  decodeInstrumentLink,
  decodePatchLink,
  encodeInstrumentLink,
  encodePatchLink,
} from '../src/utils/shareLink.ts'
import { writeDmp } from '../src/utils/writeDmp.ts'
import { library, userIds, userLibrary } from './bank-cases.mjs'

zip.configure({ useWebWorkers: false })
let groups = 0
const ok = (what) => {
  groups++
  console.log(`ok - ${what}`)
}
const mine = userIds.map((id) => userLibrary[id])
const init = library[INIT_INSTRUMENT_ID].instrument
// a file's detune 7 (-0) reads as 3, the same pitch: the one change a .dmp round trip makes
const heard = (inst) => ({
  ...inst,
  operators: inst.operators.map((o) => ({
    ...o,
    det: o.det === 7 ? 3 : o.det,
  })),
})
const everything = [...mine, ...Object.values(library)]
assert.equal(
  Object.keys(library).length,
  70,
  'the whole factory library, Init included',
)

// .dmp out and in: the exact instrument, nothing noted
for (const e of everything) {
  const back = readInstrumentFile(
    'x.dmp',
    Uint8Array.from(writeDmp(e.instrument)),
  )
  assert.deepEqual(
    back.instrument,
    heard(e.instrument),
    `${e.name}: .dmp round trip`,
  )
  assert.deepEqual(back.notes, [], `${e.name}: notes on our own file`)
}
const sevens = everything.filter((e) =>
  e.instrument.operators.some((o) => o.det === 7),
)
assert.ok(
  sevens.length > 0,
  'no instrument with detune 7 exercised the -0 case',
)
ok(
  `.dmp: ${everything.length} instruments (every import format, extremes, Init) come back exactly, detune 7 as 3 (${sevens.length} carry it)`,
)

// the library .zip: one file per instrument, names unique however the OS compares them
{
  const entries = [
    ...everything,
    { name: 'Bass', instrument: init },
    { name: 'bass', instrument: mine[0].instrument },
    { name: 'BASS', instrument: mine[1].instrument },
    { name: 'a/b', instrument: mine[2].instrument },
    { name: 'a-b', instrument: mine[3].instrument },
    { name: '', instrument: mine[4].instrument },
    { name: '...', instrument: mine[5].instrument },
  ]
  const files = libraryDmpFiles(entries)
  const lower = files.map((f) => f.name.toLowerCase())
  assert.equal(
    new Set(lower).size,
    files.length,
    `names collide ignoring case: ${lower}`,
  )
  const writer = new zip.ZipWriter(new zip.Uint8ArrayWriter())
  for (const f of files)
    await writer.add(f.name, new zip.Uint8ArrayReader(f.bytes))
  const reader = new zip.ZipReader(
    new zip.Uint8ArrayReader(await writer.close()),
  )
  const read = await reader.getEntries()
  assert.equal(read.length, entries.length, 'one zip entry per instrument')
  for (const [i, z] of read.entries()) {
    assert.equal(z.filename, files[i].name)
    const back = readInstrumentFile(
      z.filename,
      await z.getData(new zip.Uint8ArrayWriter()),
    )
    assert.deepEqual(
      back.instrument,
      heard(entries[i].instrument),
      `${z.filename}`,
    )
  }
  ok(
    `library .zip: ${entries.length} instruments, unicode and long names, case and separator clashes: one file each, read back exactly`,
  )
}

// instrument links: the exact sound; the name cut to 60 characters by design
for (const e of everything) {
  const back = decodeInstrumentLink(encodeInstrumentLink(e.name, e.instrument))
  assert.deepEqual(back.instrument, e.instrument, `${e.name}: link`)
  assert.equal(back.name, [...e.name.trim()].slice(0, 60).join('').trim())
}
ok('instrument links: every sound exact, names to 60 characters')

// a patch whose cells hold all of them, some edited after placing
const cell = (e, k) => ({
  ...structuredClone(e.instrument),
  ...(k % 3 ? {} : { fb: (e.instrument.fb + 1) % 8 }),
  origin: e.id,
})
const pool = everything.filter((e) => e.id)
const patch = {
  id: 'p-e2e',
  name: 'E2E ✓ every way in',
  routing: [0, 1, 2, 3, 3, 1],
  scenes: [0, 1, 2, 3].map((s) => ({
    lfo: s * 2,
    channels: [0, 1, 2, 3, 4, 5].map((c) =>
      cell(pool[(s * 6 + c) % pool.length], s * 6 + c),
    ),
  })),
}

// patch file: back exactly; in an editor without these sounds each is placed once
{
  const read = readPatchFile(
    JSON.stringify(encodePatchFile(patch, userLibrary)),
    init,
  )
  assert.ok(read.ok, read.reason)
  assert.deepEqual(read.file.patch, patch)
  const placed = []
  const there = placeOrigins(
    read.file,
    (id) => id in library,
    (name, inst) => {
      placed.push({ name, inst })
      return `new-${placed.length}`
    },
  )
  const origins = new Set(
    patch.scenes.flatMap((s) => s.channels.map((c) => c.origin)),
  )
  assert.equal(
    placed.length,
    [...origins].filter((id) => !(id in library)).length,
  )
  for (const { name, inst } of placed)
    assert.ok(
      mine.some(
        (e) =>
          e.name === name &&
          JSON.stringify(e.instrument) === JSON.stringify(inst),
      ),
      name,
    )
  there.scenes.forEach((s, sid) => {
    s.channels.forEach((c, cid) => {
      const { origin: _a, ...was } = patch.scenes[sid].channels[cid]
      const { origin: _b, ...now } = c
      assert.deepEqual(
        now,
        was,
        `scene ${sid} voice ${cid}: the cell's own sound`,
      )
    })
  })
  ok(
    `patch file: 24 cells from ${origins.size} instruments back exactly; ${placed.length} placed once each elsewhere`,
  )
}

// patch link: every cell's sound and its origin's name
{
  const file = decodePatchLink(encodePatchLink(patch, userLibrary))
  file.patch.scenes.forEach((s, sid) => {
    s.channels.forEach((c, cid) => {
      const want = patch.scenes[sid].channels[cid]
      const { origin: _a, ...was } = want
      const { origin, ...now } = c
      assert.deepEqual(now, was, `scene ${sid} voice ${cid}`)
      assert.equal(
        file.sources[origin].name,
        [...userLibrary[want.origin].name.trim()].slice(0, 60).join('').trim(),
      )
    })
  })
  assert.deepEqual(file.patch.routing, patch.routing)
  assert.deepEqual(
    file.patch.scenes.map((s) => s.lfo),
    [0, 2, 4, 6],
  )
  ok('patch link: 24 cells, origin names, LFOs and routing')
}

// backup: the whole state, the imported library, the patch and a user bank
{
  const v15 = JSON.parse(
    readFileSync(new URL('./fixtures/state-v15.json', import.meta.url), 'utf8'),
  )
  const settings = restoreState(v15, library, { settings: {} }).state.settings
  const base = restoreState(v15, library, { settings })
  assert.ok(base.ok)
  const state = {
    ...base.state,
    library: {
      ...base.state.library,
      ...Object.fromEntries(mine.map((e) => [e.id, e])),
    },
    patches: { ...base.state.patches, [patch.id]: patch },
    bank: {
      size: 9,
      overrides: { 0: mine[0].id, 4: mine[3].id, 30: mine[1].id },
      name: 'Live set',
      file: 'Live set 2026-01-31.json',
    },
  }
  const back = restoreState(JSON.parse(JSON.stringify(state)), library, {
    settings,
  })
  assert.ok(back.ok, back.reason)
  assert.equal(back.state.version, CURRENT_VERSION)
  assert.equal(back.dangling, 0)
  for (const e of mine) assert.deepEqual(back.state.library[e.id], e, e.name)
  assert.deepEqual(back.state.patches[patch.id], patch)
  assert.deepEqual(back.state.bank, state.bank)
  ok(
    `backup: ${mine.length} imported instruments, the patch and the bank come back exactly`,
  )
}

console.log(`io-roundtrip: ${groups} groups passed`)
