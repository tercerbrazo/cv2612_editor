// The repo is MIT and the product is sold: no tracked file may carry a non-commercial license.
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { readFileSync } from 'node:fs'

const NON_COMMERCIAL = /\b(by-nc|cc[- ]by[- ]nc|non-?commercial)\b/i
const files = execFileSync('git', ['ls-files', '-z'], { encoding: 'utf8' })
  .split('\0')
  .filter(Boolean)
assert.ok(files.length > 50, `git ls-files listed only ${files.length} files`)

const offenders = files.filter(
  (f) =>
    f !== 'scripts/test-licenses.mjs' &&
    NON_COMMERCIAL.test(readFileSync(f, 'latin1')),
)
assert.deepEqual(
  offenders,
  [],
  `non-commercial license found in: ${offenders.join(', ')}`,
)
console.log(`licenses: ${files.length} tracked files, none non-commercial`)
