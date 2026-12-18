// A baseline the coverage script writes must pass `yarn lint` as written, whatever its shape.
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { readFileSync, rmSync, writeFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { BIOME, formatJson } from './biome-json.mjs'

const PATH = 'scripts/coverage-baseline.json'
const PROBE = new URL('biome-json.probe.json', import.meta.url)
// stdin check exits 1 on any input in biome 2.4: a real file under the repo config
const lintClean = (text) => {
  writeFileSync(PROBE, text)
  try {
    const args = ['check', '--error-on-warnings', fileURLToPath(PROBE)]
    return spawnSync(BIOME, args).status === 0
  } finally {
    rmSync(PROBE)
  }
}

const shapes = {
  'short objects biome collapses': {
    a: { line: 100, lines: 2, missed: 0 },
    b: [1, 2, 3],
  },
  'long arrays past the line width': {
    notLoaded: Array.from({ length: 40 }, (_, i) => `src/x${i}.tsx`),
  },
  'nesting and odd keys': {
    'src/ü ñ.ts': { deep: { deeper: [{ x: -1.5 }, null, true, 'é'] } },
  },
  'the committed baseline': JSON.parse(
    readFileSync(new URL('coverage-baseline.json', import.meta.url), 'utf8'),
  ),
}
assert.ok(
  !lintClean(
    `${JSON.stringify(shapes['short objects biome collapses'], null, 1)}\n`,
  ),
  'the check cannot tell a 1-space dump from biome layout',
)
for (const [name, value] of Object.entries(shapes))
  assert.ok(
    lintClean(formatJson(value, PATH)),
    `formatJson output fails biome check: ${name}`,
  )
assert.equal(
  formatJson(shapes['the committed baseline'], PATH),
  readFileSync(new URL('coverage-baseline.json', import.meta.url), 'utf8'),
  'the committed baseline is not what the writer would write',
)
console.log(
  `ok - biome-json: ${Object.keys(shapes).length} shapes pass biome check as written; a 1-space dump does not`,
)
