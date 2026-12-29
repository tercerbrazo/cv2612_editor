// Every browser suite runs in the coverage-measured CI step and leaves its coverage there.
import assert from 'node:assert/strict'
import { readdirSync, readFileSync } from 'node:fs'
import {
  BROWSER_SUITES,
  coverageFile,
  missingCoverage,
  unwiredBrowserSuites,
} from './suites.mjs'

const scripts = readdirSync(new URL('.', import.meta.url)).map(
  (f) => `scripts/${f}`,
)
const browserFiles = scripts.filter((f) =>
  /^scripts\/test-browser.*\.mjs$/.test(f),
)
assert.ok(
  browserFiles.length >= BROWSER_SUITES.length,
  `found ${browserFiles.length} test-browser*.mjs, BROWSER_SUITES lists ${BROWSER_SUITES.length}`,
)
assert.deepEqual(
  unwiredBrowserSuites(scripts),
  [],
  'browser suites outside BROWSER_SUITES, so outside the coverage run',
)
assert.deepEqual(
  unwiredBrowserSuites([
    'scripts/test-browser-new.mjs',
    'scripts/test-bank.mjs',
  ]),
  ['scripts/test-browser-new.mjs'],
  'a new test-browser-*.mjs left out of BROWSER_SUITES is not reported',
)

// every mutation script runs in CI: one left to `npm run` by hand guards nothing
{
  const ci = readFileSync(
    new URL('../.github/workflows/ci.yml', import.meta.url),
    'utf8',
  )
  const mutators = scripts.filter((f) => /^scripts\/mutate-.*\.mjs$/.test(f))
  assert.ok(mutators.length > 0, 'no scripts/mutate-*.mjs found')
  assert.deepEqual(
    mutators.filter((f) => !ci.includes(`node ${f}`)),
    [],
    'mutation scripts no CI step runs',
  )
}

for (const [name, , , file] of BROWSER_SUITES) {
  const src = readFileSync(new URL(`../${file}`, import.meta.url), 'utf8')
  assert.ok(
    /from '\.\/browser-harness\.mjs'/.test(src) &&
      /await b\.close\(\)/.test(src)
      ? true
      : /process\.env\.BROWSER_COVERAGE/.test(src),
    `${name}: neither awaits the harness's close(), which writes its coverage, nor reads BROWSER_COVERAGE itself`,
  )
}

const all = BROWSER_SUITES.map((s) => coverageFile(s.at(-1)))
assert.equal(
  new Set(all).size,
  all.length,
  `two browser suites share a coverage file: ${all}`,
)
assert.deepEqual(
  missingCoverage(all),
  [],
  'every suite wrote its coverage, yet some are reported missing',
)
assert.deepEqual(
  missingCoverage(all.filter((f) => f !== 'test-browser-flash.json')),
  ['test-browser-flash.json'],
  'a browser suite that left no coverage is not reported',
)

// a fake MIDI Out read after a timed wait or a count-unchanged loop: drainWire asks the editor instead
const WIRE =
  /window\.__(sent|all|cc1|out|wire)\b|window\.__other\.length|\b(sent|wire)\(\)/
const timedWireWaits = (file, src) => {
  const lines = src.split('\n')
  const hits = []
  lines.forEach((l, i) => {
    const after = lines.slice(i + 1, i + 4).join('\n')
    const before = lines.slice(Math.max(0, i - 4), i + 1).join('\n')
    if (/await sleep\((?!\w*WINDOW_MS\))/.test(l) && WIRE.test(after))
      hits.push(`${file}:${i + 1}: ${l.trim()}`)
    else if (/(===|!==)\s*(last|prev|n|syncLen)\b/.test(l) && WIRE.test(before))
      hits.push(`${file}:${i + 1}: ${l.trim()}`)
  })
  return hits
}
const OLD_DRAIN = `const drained = async () => {
  let last = -1
  await until('the wire drained', async () => {
    await sleep(500)
    const n = await js('window.__all.length')
    const still = n === last`
assert.equal(
  timedWireWaits('old', OLD_DRAIN).length,
  2,
  'the guard misses a count-unchanged drain loop',
)
assert.equal(
  timedWireWaits(
    'rate',
    'await sleep(RATE_WINDOW_MS)\nconst n = await js("window.__sent.length")',
  ).length,
  0,
  'a named rate window is not a drain',
)
const scanned = scripts.filter(
  (f) =>
    f.endsWith('.mjs') &&
    !f.endsWith('/browser-harness.mjs') &&
    !f.endsWith('/test-suite-wiring.mjs'),
)
const wireReaders = scanned.filter((f) =>
  WIRE.test(readFileSync(new URL(`../${f}`, import.meta.url), 'utf8')),
)
assert.ok(
  wireReaders.length >= 7,
  `only ${wireReaders.length} scripts read a fake MIDI Out: is the pattern stale?`,
)
assert.deepEqual(
  scanned.flatMap((f) =>
    timedWireWaits(
      f,
      readFileSync(new URL(`../${f}`, import.meta.url), 'utf8'),
    ),
  ),
  [],
  'timed waits on the wire: use drainWire from browser-harness.mjs',
)

// a mouse click on a view tab can miss it; toView (clickThrough) resends one that does
const VIEW_TAB_CLICK =
  /(?<![.\w])click\(\s*`\[\.\.\.document\.querySelectorAll\('\.app-header a\[data-view\]'\)\]/g
const viewTabClicks = (file, src) =>
  [...src.matchAll(VIEW_TAB_CLICK)].map(
    (m) => `${file}:${src.slice(0, m.index).split('\n').length}`,
  )
assert.equal(
  viewTabClicks(
    'old',
    "await click(\n  `[...document.querySelectorAll('.app-header a[data-view]')].find((a) => a.textContent.trim() === 'Editor')`,\n)",
  ).length,
  1,
  'the guard misses a mouse click on a view tab',
)
assert.equal(
  viewTabClicks(
    'js',
    "js(`[...document.querySelectorAll('.app-header a[data-view]')].find((a) => a.textContent === 'Editor').click()`)",
  ).length,
  0,
  'an element.click() cannot miss and is not a mouse click',
)
assert.deepEqual(
  scanned.flatMap((f) =>
    viewTabClicks(f, readFileSync(new URL(`../${f}`, import.meta.url), 'utf8')),
  ),
  [],
  'mouse clicks on a view tab: use toView, which resends a click that missed',
)

const ci = readFileSync(
  new URL('../.github/workflows/ci.yml', import.meta.url),
  'utf8',
)
const run = ci.match(/BROWSER_COVERAGE=(\S+) yarn test:browser-checks/)
assert.ok(
  run,
  'ci.yml does not run yarn test:browser-checks under BROWSER_COVERAGE',
)
assert.ok(
  ci.includes(`node scripts/coverage.mjs browser "${run[1]}"`),
  `ci.yml does not hold ${run[1]} to the browser baseline`,
)
console.log(
  `ok - suite wiring: ${browserFiles.length} test-browser*.mjs, all in BROWSER_SUITES, each writes its coverage; ci.yml measures them all; ${wireReaders.length} scripts read a fake MIDI Out, none on a timer; no view tab clicked past toView`,
)
