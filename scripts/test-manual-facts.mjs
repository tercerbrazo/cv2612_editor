// Facts the tutorial states that editor CI can check without the firmware repo: the release it
// documents, its anchors, its print palette, and the lab code's number format.
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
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

console.log(
  `ok - tutorial: documents ${newest}, ${hrefs.length} in-page links land, print palette light, numbers through num.js (${checks} checks)`,
)
