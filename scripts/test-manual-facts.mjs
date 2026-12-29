// Facts the tutorial states that editor CI can check without the firmware repo: the release it
// documents, its anchors, its print palette, and the lab code's number format.
import assert from 'node:assert/strict'
import { readdirSync, readFileSync } from 'node:fs'
import { manualSources } from './manual-sources.mjs'

const { html, modules, styles } = manualSources()
let checks = 0

// the documented release is the newest stable one the editor flashes (manifest from the firmware's release tool)
const manifest = JSON.parse(
  readFileSync(new URL('../public/firmware/manifest.json', import.meta.url)),
)
const stable = manifest.firmwares.filter((f) => !f.dev).map((f) => f.version)
assert.ok(
  stable.length,
  'public/firmware/manifest.json lists no stable firmware',
)
const newest = stable
  .map((v) => [v, v.slice(1).split('.').map(Number)])
  .sort(([, a], [, b]) => b[0] - a[0] || b[1] - a[1])[0][0]
const fw = JSON.parse(
  html.match(
    /<script id="fw-data" type="application\/json">([\s\S]*?)<\/script>/,
  )[1],
)
assert.equal(
  fw.release,
  newest,
  `the tutorial documents ${fw.release}, the editor's newest stable firmware is ${newest}: run the firmware's gen_manual_data.py --inject`,
)
const shown = [
  ...html.matchAll(/<span data-fw="release">([^<]*)<\/span>/g),
].map((m) => m[1])
assert.ok(shown.length >= 2, `only ${shown.length} release spans found`)
assert.deepEqual(
  [...new Set(shown)],
  [newest],
  'a release span disagrees with #fw-data',
)
checks++

// the spec sheet's firmware-derived rows stay spans the firmware's gen_manual_data.py fills
const sheet = html.match(/<aside class="spec"[\s\S]*?<\/aside>/)?.[0]
assert.ok(sheet, 'no <aside class="spec"> spec sheet')
const specKeys = [
  'ym-rate',
  'voct-step',
  'voct-rate',
  'voct-latency',
  'xyz-rate',
  'xyz-latency',
]
for (const key of specKeys)
  assert.match(
    sheet,
    new RegExp(`<span data-fw="${key}">[^<]+</span>`),
    `the spec sheet lost its ${key} fact`,
  )
checks++

// every in-page link lands on an id; the JS builds no #links of its own the page lacks
const ids = new Set([...html.matchAll(/\bid="([^"]+)"/g)].map((m) => m[1]))
const hrefs = [...html.matchAll(/href="#([^"]+)"/g)].map((m) => m[1])
assert.ok(
  hrefs.length >= 60,
  `only ${hrefs.length} in-page links found; the scan is not reading the page`,
)
const broken = [...new Set(hrefs.filter((h) => !ids.has(h)))]
assert.deepEqual(
  broken,
  [],
  `in-page links to ids that do not exist: ${broken}`,
)
checks++

// print: every ground token the page paints with is redefined light, none left on the dark theme
const css = [...styles.values()].join('\n')
const print = css.match(/@media print \{([\s\S]*?)\n\}/)?.[1]
assert.ok(print, 'manual.css has no @media print block')
for (const token of [
  '--bg',
  '--fg',
  '--muted',
  '--line',
  '--zebra',
  '--raise',
]) {
  const def = print.match(new RegExp(`${token}:\\s*([^;]+);`))?.[1]
  assert.ok(
    def,
    `print does not redefine ${token}: it would print on the dark theme`,
  )
  assert.doesNotMatch(
    def,
    /var\(--(black|white)\)|var\(--grey-/,
    `print ${token} is "${def}", a screen-theme colour`,
  )
}
checks++

// numbers reach the reader through num.js (decimal comma); a bare toFixed() into text prints a point
const SVG_COORD =
  /(x[12]?|y[12]?|cx|cy|left|r)="?\$\{[^}]*toFixed|\$\{[^}]*toFixed\([^)]*\)\}[ ,%]|toFixed\(3\)/
const bare = [...modules]
  .filter(([path]) => !path.endsWith('num.js'))
  .flatMap(([path, text]) =>
    text
      .split('\n')
      .flatMap((line, i) =>
        /toFixed\(/.test(line.replace(new RegExp(SVG_COORD, 'g'), ''))
          ? [`${path.split('/').pop()}:${i + 1}`]
          : [],
      ),
  )
assert.deepEqual(
  bare,
  [],
  `toFixed() outside num.js, a decimal point on the page: ${bare}`,
)
checks++

// who takes X·Y·Z in each play mode is measured on the firmware (fw-data voices.axes): the page
// renders it, never types it. One entry per mode, in the firmware's order, and no hand-made copy.
const modeNames = fw.modes.map((m) => m.name)
assert.deepEqual(
  Object.keys(fw.voices?.axes ?? {}),
  modeNames,
  'fw-data voices.axes must list every play mode in the firmware order: run gen_manual_data.py --inject',
)
const axesCells = [...html.matchAll(/data-axes="([A-Z]+)"/g)].map((m) => m[1])
assert.deepEqual(
  axesCells,
  modeNames,
  'the play-mode table needs one data-axes cell per mode, in order',
)
assert.doesNotMatch(
  html,
  /class="chip c[XYZ]"/,
  'a hand-typed taken-axis chip in the page: the X · Y · Z column comes from fw-data',
)
const labCode = [...modules].find(([path]) =>
  path.endsWith('modes-lab.js'),
)?.[1]
assert.ok(labCode, 'no modes-lab.js among the manual modules')
assert.match(
  labCode,
  /T\.axes\b/,
  'the modes lab must read fw-data voices.axes',
)
const typed = labCode.match(
  /\b(MONO|DUO|TRIO|CHORD|SEQ|RAND|POLY)\s*:\s*['"`][xyzXYZ]{1,3}['"`]|\b(MONO|DUO|TRIO|CHORD|SEQ|RAND|POLY)\s*:\s*\{\s*[xyz]\s*:/,
)
assert.equal(
  typed,
  null,
  `modes-lab.js types a per-mode axis table (${typed?.[0]}): read fw-data voices.axes`,
)
checks++

// instrument counts come from the firmware's data-fw fields; a bare "41 instrumentos" goes stale
const unspanned = html
  .replace(/<span data-fw="[a-z-]+">[^<]*<\/span>/g, '')
  .match(/\b\d+\s*(<\/b>\s*)?instrumentos\b/g)
assert.equal(unspanned, null, `an instrument count typed by hand: ${unspanned}`)
assert.equal(
  fw.instruments[0].name,
  'Init',
  'dial position 1 is no longer Init: the dial text calls it Init',
)
checks++

// the labs run on the firmware's constants from fw-data, never on their own copies
const COPIES = [
  [
    /MOD\.deadband\(/,
    'a trimmer read skipping the edge snap: use MOD.trimmer()',
  ],
  [
    /\[\s*0,\s*85,\s*170,\s*255\s*\]|\[\s*-128,\s*-43,\s*42,\s*127\s*\]/,
    'scene positions typed by hand: use scenePositions(fw.morph.segment)',
  ],
  [/\/\s*85\b/, 'nearest scene by /85: use nearestScene()'],
  [/\bFB_MAX\s*=\s*\d/, 'FB range typed by hand: use modfacts.fb_max'],
  [
    /\b(MONO|DUO|TRIO|CHORD)\s*:\s*['"`][xyz]{1,3}['"`]/,
    'a per-mode axis table typed by hand: use fw-data voices.axes',
  ],
]
const copies = [...modules]
  .filter(([path]) => !/\/(mod-engine|fw)\.js$/.test(path))
  .flatMap(([path, text]) =>
    COPIES.filter(([re]) => re.test(text)).map(
      ([, why]) => `${path.split('/').pop()}: ${why}`,
    ),
  )
assert.deepEqual(copies, [], 'lab code with its own copy of a firmware fact')
for (const k of ['fb_max', 'trim_deadband', 'trim_edge_snap', 'cv_span'])
  assert.ok(
    fw.modfacts?.[k] !== undefined,
    `fw-data modfacts lacks ${k}: run gen_manual_data.py --inject`,
  )
assert.ok(
  Array.isArray(fw.morph?.zone) &&
    fw.morph.zone.length === 256 &&
    fw.morph.jumps?.includes('al'),
  'fw-data morph lacks the jump zones: run gen_manual_data.py --inject',
)
checks++

// the editor sections name buttons by their on-screen text: each one is still in the editor's code
{
  const src = readdirSync(new URL('../src/', import.meta.url), {
    recursive: true,
  })
    .filter((f) => /\.tsx?$/.test(f))
    .map((f) => readFileSync(new URL(`../src/${f}`, import.meta.url), 'utf8'))
    .join('\n')
  const named = ['live', 'compartir', 'banco'].flatMap((id) => {
    const sec = html.match(
      new RegExp(`<h3 id="${id}">[\\s\\S]*?(?=<h3 |</section>)`),
    )
    assert.ok(sec, `the editor section lost its #${id} part`)
    return [...sec[0].matchAll(/<span class="ui">([^<]+)<\/span>/g)].map(
      (m) => m[1],
    )
  })
  assert.ok(
    named.length >= 4,
    `only ${named.length} buttons named in #live and #compartir`,
  )
  const gone = named.filter((n) => !src.includes(n))
  assert.deepEqual(
    gone,
    [],
    `the manual names buttons the editor no longer has: ${gone}`,
  )
  checks++
}

// the dial counts come from the firmware's bank; the editor ships the same list as its default bank
{
  const gen = readFileSync(
    new URL('../src/utils/defaultBank.gen.ts', import.meta.url),
    'utf8',
  )
  const shipped = JSON.parse(
    gen.match(
      /export const DEFAULT_BANK: readonly string\[\] = (\[[^\]]*\])/,
    )[1],
  )
  assert.deepEqual(
    fw.instruments.map((i) => i.name),
    shipped,
    "the tutorial's dial bank differs from the editor's DEFAULT_BANK",
  )
  checks++
}

// "hasta N; de fábrica está lleno": the editor's bank capacity is the factory bank's size
{
  const gen = readFileSync(
    new URL('../src/utils/defaultBank.gen.ts', import.meta.url),
    'utf8',
  )
  const capacity = Number(gen.match(/export const BANK_CAPACITY = (\d+)/)?.[1])
  assert.equal(
    capacity,
    fw.instruments.length,
    `the tutorial says the factory bank fills the dial (${fw.instruments.length}), the editor's BANK_CAPACITY is ${capacity}`,
  )
  checks++
}

// the dial lab buckets the knob like the firmware's even_zone: N+1 equal zones, centres land home
{
  const { evenZone, zoneCentre } = await import('../public/manual-doc/fw.js')
  const n = fw.instruments.length + 1
  const width = Array(n).fill(0)
  for (let v = -128; v <= 127; v++) width[evenZone(v, n)]++
  assert.ok(
    Math.max(...width) - Math.min(...width) <= 1,
    `dial zones are not equal: ${width}`,
  )
  for (let z = 0; z < n; z++)
    assert.equal(
      evenZone(zoneCentre(z, n), n),
      z,
      `zone ${z} centre lands elsewhere`,
    )
  // fw-data voices.chord is the firmware's even_zone(trim_edge_snap(k), CHORD_COUNT)
  const { makeMod } = await import('../public/manual-doc/mod-engine.js')
  const snap = makeMod(fw.modfacts).edgeSnap
  for (let k = -128; k <= 127; k++)
    assert.equal(
      evenZone(snap(k), fw.voices.chords.length),
      fw.voices.chord[k + 128],
      `evenZone disagrees with the firmware's even_zone at knob ${k}`,
    )
  const dial = readFileSync(
    new URL('../public/manual-doc/config-dial.js', import.meta.url),
    'utf8',
  )
  assert.ok(
    /evenZone\(/.test(dial) && !/Math\.round/.test(dial),
    'config-dial.js must bucket the knob with evenZone (the firmware rule), not its own rounding',
  )
  checks++
}

// Spanish lists ("1, 2 y 3") come from num.js list(), not a join that says "1 y 2 y 3"
{
  const joins = [...modules]
    .filter(([f]) => !f.endsWith('num.js'))
    .filter(([, t]) => /\.join\(\s*' y '\s*\)/.test(t))
    .map(([f]) => f)
  assert.deepEqual(
    joins,
    [],
    `a list joined with ' y ' outside num.js: ${joins}`,
  )
  checks++
}

console.log(
  `ok - tutorial: documents ${newest}, ${hrefs.length} in-page links land, print palette light, numbers through num.js (${checks} checks)`,
)
