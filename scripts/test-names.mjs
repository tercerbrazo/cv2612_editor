// One vocabulary across the editor, the MIDI chart and the manual.
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { readFileSync } from 'node:fs'
import { MOD_MODE_NAMES } from '../src/utils/modModes.ts'
import { manualSources } from './manual-sources.mjs'

const manual = manualSources().text

for (const name of MOD_MODE_NAMES)
  assert.ok(
    manual.includes(`<tr><td><b>${name}</b>`),
    `the manual's mode table must have a ${name} row`,
  )
// the order is anchored outside the list: the editor's default mode is the one the manual calls factory
const defaultMode = Number(
  readFileSync(new URL('../src/context.tsx', import.meta.url), 'utf8').match(
    /^\s*mmx: (\d),/m,
  )?.[1],
)
const factoryRow = manual.match(
  /<tr><td><b>([^<]+)<\/b><br><small>de fábrica<\/small>/,
)?.[1]
assert.ok(
  Number.isInteger(defaultMode) && factoryRow,
  'need the default mmx in context.tsx and the factory row in the manual',
)
assert.equal(
  MOD_MODE_NAMES[defaultMode],
  factoryRow,
  `default mode ${defaultMode} must be the manual's factory mode`,
)
const label = manual.match(/const LABEL = \{([^}]*)\}/)
assert.ok(label, 'the manual lab must keep its LABEL map')
assert.deepEqual(
  [...label[1].matchAll(/'([^']+)'/g)].map((m) => m[1]).sort(),
  [...MOD_MODE_NAMES].sort(),
  'manual lab LABEL values = MOD_MODE_NAMES',
)

const RETIRED =
  /\b(Absolute|Direct Morph|Linked Morph|LINKED|DIRECT|ABSOLUTE|Tunning|TUNNING)\b|CV-2612/
const files = execFileSync(
  'git',
  ['ls-files', 'src', 'scripts', 'public', 'index.html'],
  { encoding: 'utf8' },
)
  .split('\n')
  .filter(
    (f) =>
      f &&
      f !== 'scripts/test-names.mjs' &&
      /\.(tsx?|m?js|html|json|css)$/.test(f),
  )
assert.ok(files.length > 30, `git ls-files listed only ${files.length} files`)
const stale = files
  .flatMap((f) =>
    readFileSync(f, 'utf8')
      .split('\n')
      .map((l, i) => [f, i + 1, l]),
  )
  .filter(([, , l]) => RETIRED.test(l))
  .map(([f, n, l]) => `${f}:${n}: ${l.trim().slice(0, 80)}`)
assert.deepEqual(stale, [], `retired names still in use:\n${stale.join('\n')}`)

const chart = JSON.parse(
  execFileSync(
    'node',
    ['--experimental-transform-types', 'scripts/gen-midi-chart.mjs', '--json'],
    { encoding: 'utf8' },
  ),
)
assert.ok(
  chart.patch.every((r) => !('op' in r)),
  'the chart exports opDigit only: a register-order op index mislabels operators',
)
const tl = chart.patch.filter((r) => r.id === 'tl').map((r) => r.opDigit)
assert.deepEqual(
  tl,
  ['1', '2', '3', '4'],
  'operator rows in the order and numbering the editor shows',
)
const md = execFileSync(
  'node',
  ['--experimental-transform-types', 'scripts/gen-midi-chart.mjs'],
  { encoding: 'utf8' },
)
for (const ax of 'XYZ') {
  const row = md.split('\n').find((l) => l.includes(`Modulation mode ${ax} (`))
  assert.ok(row, `the chart must list Modulation mode ${ax}`)
  for (const [i, name] of MOD_MODE_NAMES.entries())
    assert.ok(
      row.includes(`${i} ${name}`),
      `chart row for ${ax} must say "${i} ${name}": ${row}`,
    )
}
console.log(
  `names: ${MOD_MODE_NAMES.join(' / ')} across ${files.length} files, chart and manual`,
)
