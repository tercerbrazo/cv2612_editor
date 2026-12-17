// One name rule for everything the user names (src/utils/names.ts): links, the library, patches,
// files and saves. Blank names never enter; controls never render; dedup agrees with what a link cuts.
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { cleanName } from '../src/utils/askName.ts'
import { cutName, NAME_MAX, toName } from '../src/utils/names.ts'
import { encodePatchFile, readPatchFile } from '../src/utils/patchFile.ts'
import {
  blankPatch,
  factoryLibrary,
  INIT_INSTRUMENT_ID,
  restoreState,
  UNNAMED,
} from '../src/utils/persist.ts'
import { readInstrumentFile } from '../src/utils/readInstrumentFile.ts'
import {
  decodeInstrumentLink,
  encodeInstrumentLink,
  placeInLibrary,
} from '../src/utils/shareLink.ts'
import { writeDmp } from '../src/utils/writeDmp.ts'
import { FACTORY_SOUNDS } from './factory-bank.mjs'

let n = 0
const ok = (what) => {
  n++
  console.log(`ok - ${what}`)
}
const factory = factoryLibrary(FACTORY_SOUNDS)
const init = factory[INIT_INSTRUMENT_ID].instrument
const A = { ...init, al: 1 }
const B = { ...init, al: 2 }
const viaLink = (name, inst) =>
  decodeInstrumentLink(encodeInstrumentLink(name, inst)).name

// #8: a name clashing with an entry of another sound is numbered; the same name and sound again
// reuses that numbered entry, whatever the length and wherever the 60-character cut lands
{
  let cases = 0
  for (let len = 40; len <= 80; len++)
    for (const space of [null, 56, 57, 58, 59, 60]) {
      const chars = Array.from({ length: len }, (_, i) =>
        i === space ? ' ' : String.fromCharCode(97 + (i % 26)),
      )
      const name = chars.join('')
      const entries = [{ id: 'a', name: toName(name), instrument: A }]
      const placed = placeInLibrary(entries, name, B)
      assert.ok('name' in placed, `${len}/${space}: a clash with another sound`)
      assert.ok(
        [...placed.name].length <= NAME_MAX,
        `${len}/${space}: the numbered name ${JSON.stringify(placed.name)} is past ${NAME_MAX} characters`,
      )
      entries.push({ id: 'b', name: placed.name, instrument: B })
      for (const again of [name, viaLink(name, B)])
        assert.deepEqual(
          placeInLibrary(entries, again, B),
          { reuse: 'b' },
          `${len} characters, space at ${space}: the same name and sound added a third copy instead of reusing ${JSON.stringify(placed.name)}`,
        )
      cases++
    }
  // a numbered entry saved before the cut, its whole name before " (2)"
  const long = 'x'.repeat(58)
  assert.deepEqual(
    placeInLibrary(
      [
        { id: 'a', name: long, instrument: A },
        { id: 'old', name: `${long} (2)`, instrument: B },
      ],
      long,
      B,
    ),
    { reuse: 'old' },
    'an older numbered entry past 60 characters is not reused',
  )
  ok(
    `dedup: ${cases} names of 40-80 characters, cut on or off a space, file and link alike, reuse their numbered entry`,
  )
}

// #13: controls read as a space, bidi controls are dropped, then trimmed and cut
{
  assert.equal(cutName('tab\there'), 'tab here')
  assert.equal(cutName('line\nbreak\r\n'), 'line break')
  assert.equal(cutName('‮gnp.exe'), 'gnp.exe', 'RLO override kept')
  assert.equal(cutName('a⁦b⁩c‏d؜'), 'abcd')
  assert.equal(cutName('del\u007F'), 'del')
  assert.equal(
    cutName(`${'a'.repeat(59)} b`),
    'a'.repeat(59),
    'a cut that lands on a space keeps it',
  )
  assert.equal(
    viaLink('‮evil\u0000name', A),
    'evil name',
    'a link carries the controls',
  )
  ok('control and bidi characters never reach a name')
}

// #9: blank names enter nowhere
{
  for (const blank of ['', '   ', '‮', '\t\n', '‎ ‏'])
    assert.throws(
      () => toName(blank),
      /^Error: name must be 1-60 characters$/,
      `${JSON.stringify(blank)} named something`,
    )
  assert.equal(cleanName('‮'), null, 'a prompt answer of a bidi mark')
  for (const entries of [[], [{ id: 'old', name: '', instrument: A }]])
    assert.throws(
      () => placeInLibrary(entries, ' ', A),
      /name must be 1-60/,
      `a shared instrument without a name was placed among ${entries.length} entries`,
    )
  const dmp = Uint8Array.from(writeDmp(A))
  assert.throws(
    () => readInstrumentFile('.dmp', dmp),
    /^Error: \.dmp: a file without a name before \.dmp names no instrument$/,
    'a file named only by its extension imported as a blank name',
  )
  assert.equal(readInstrumentFile(' Bell .dmp', dmp).name, 'Bell')
  const doc = encodePatchFile(blankPatch(init, 'p', 'Set'), factory)
  for (const [what, damage] of [
    ['patch', (d) => (d.patch.name = ' ')],
    ['source', (d) => (d.sources[Object.keys(d.sources)[0]].name = '‪')],
  ]) {
    const d = structuredClone(doc)
    damage(d)
    const read = readPatchFile(JSON.stringify(d), init)
    assert.deepEqual(
      read,
      {
        ok: false,
        reason:
          'The patch file holds a blank name (name must be 1-60 characters).',
      },
      `a patch file with a blank ${what} name was read`,
    )
  }
  ok('a blank name is refused: typed, linked, an instrument file, a patch file')
}

// #9: a save holding a name outside the rule loads, the name repaired and reported
{
  const v15 = JSON.parse(
    readFileSync(new URL('./fixtures/state-v15.json', import.meta.url), 'utf8'),
  )
  const settings = restoreState(v15, factory, { settings: {} }).state.settings
  const base = restoreState(v15, factory, { settings }).state
  const mine = (id, name) => ({ id, name, system: false, instrument: A })
  const saved = {
    ...base,
    library: {
      ...base.library,
      u1: mine('u1', ''),
      u2: mine('u2', 'x'.repeat(200)),
      u3: mine('u3', 'tab\there'),
      u4: mine('u4', UNNAMED),
    },
    patches: {
      ...base.patches,
      [base.pid]: { ...base.patches[base.pid], name: ' ' },
    },
  }
  const r = restoreState(JSON.parse(JSON.stringify(saved)), factory, {
    settings,
  })
  assert.ok(r.ok, r.reason)
  const names = ['u1', 'u2', 'u3', 'u4'].map((id) => r.state.library[id].name)
  assert.deepEqual(
    names,
    [`${UNNAMED} (2)`, 'x'.repeat(60), 'tab here', UNNAMED],
    'saved names outside the rule',
  )
  assert.equal(r.state.patches[base.pid].name, UNNAMED)
  assert.deepEqual(r.renamed, [
    `""→"${UNNAMED} (2)"`,
    `"${'x'.repeat(200)}"→"${'x'.repeat(60)}"`,
    '"tab\\there"→"tab here"',
    `" "→"${UNNAMED}"`,
  ])
  ok(
    'a save with blank, long or control names loads them repaired, and says which',
  )
}

console.log(`\n${n} name-rule checks passed`)
