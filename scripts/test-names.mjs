// One vocabulary across the editor, the MIDI chart and the manual.
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { readFileSync } from 'node:fs'
import { flashLabel, ROUTE_LABEL } from '../src/flasher/routes.ts'
import { initialSettings } from '../src/utils/defaultSettings.ts'
import { MOD_MODE_MENU, MOD_MODE_NAMES } from '../src/utils/modModes.ts'
import { MAX_VOICES } from '../src/utils/playModes.gen.ts'
import { manualSources } from './manual-sources.mjs'

const manual = manualSources().text

for (const name of MOD_MODE_NAMES)
  assert.ok(
    manual.includes(`<tr><td><b>${name}</b>`),
    `the manual's mode table must have a ${name} row`,
  )
// the order is anchored outside the list: the editor's default mode is the one the manual calls factory
const defaultMode = initialSettings.mmx
const factoryRow = manual.match(
  /<tr><td><b>([^<]+)<\/b><br><small>de fábrica<\/small>/,
)?.[1]
assert.ok(
  Number.isInteger(defaultMode) && factoryRow,
  'need the default mmx in defaultSettings.ts and the factory row in the manual',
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
const xyzLab = readFileSync(
  new URL('../public/manual-doc/xyz-lab.js', import.meta.url),
  'utf8',
)
const say = xyzLab.match(/const SAY = \{([\s\S]*?)\n\s*\}/)
assert.ok(say, 'the manual lab must keep its SAY map')
const labelOf = Object.fromEntries(
  [...label[1].matchAll(/(\w+): '([^']+)'/g)].map((m) => [m[1], m[2]]),
)
assert.deepEqual(
  [...say[1].matchAll(/^\s*(\w+): ['`]/gm)].map((m) => labelOf[m[1]]),
  MOD_MODE_MENU.map((v) => MOD_MODE_NAMES[v]),
  'the editor menu lists the modes in the tutorial lab order',
)
const app = readFileSync(new URL('../src/App.tsx', import.meta.url), 'utf8')
const helpAnchor = app.match(/MANUAL_PATH\}#([\w-]+)/)?.[1]
assert.ok(helpAnchor, 'the Modulation ? links to a tutorial section')
assert.ok(
  manual.includes(`id="${helpAnchor}"`),
  `the tutorial has the #${helpAnchor} section the Modulation ? points at`,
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
// MULTI: channel n is voice n for the firmware's MAX_VOICES voices (module_voices.cpp, handle_note)
assert.equal(
  chart.multiChannels,
  `1-${MAX_VOICES}`,
  'chart JSON: MULTI channels',
)
assert.ok(
  md
    .split('\n')
    .some((l) =>
      l.startsWith(
        `| 1-${MAX_VOICES} in MULTI | Notes: channel n plays voice n`,
      ),
    ),
  'the channel map must say MULTI maps channels 1-MAX_VOICES to voices',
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

// the tutorial names the flash button as System shows it on each route
{
  const said = [
    ...manual.matchAll(/<span class="ui">(Flash over [^<]+)<\/span>/g),
  ].map((m) => m[1])
  const labels = Object.keys(ROUTE_LABEL).map(flashLabel)
  assert.deepEqual(
    said.filter((t) => !labels.includes(t)),
    [],
    `the tutorial names a flash button System does not have (it has ${labels.join(', ')})`,
  )
  for (const l of labels)
    assert.ok(said.includes(l), `the tutorial never names «${l}»`)
  console.log(
    `ok - the tutorial names the flash button ${said.length} times, as System shows it on both routes`,
  )
}
