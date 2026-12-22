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
  `ok - suite wiring: ${browserFiles.length} test-browser*.mjs, all in BROWSER_SUITES, each writes its coverage; ci.yml measures them all`,
)
