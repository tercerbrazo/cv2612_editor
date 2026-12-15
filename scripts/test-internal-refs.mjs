// The repo is public: internal decision/bug codes (DR-, BUG-, A-, M-, F- and a number) mean nothing to a reader; say the behaviour.
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'

const root = new URL('..', import.meta.url).pathname
const BINARY = /\.(png|jpe?g|gif|ico|wasm|hex|syx|woff2?|zip)$/i
const files = execFileSync(
  'git',
  ['ls-files', '-z', '--cached', '--others', '--exclude-standard'],
  {
    cwd: root,
    encoding: 'utf8',
  },
)
  .split('\0')
  .filter((f) => f && !BINARY.test(f))
for (const must of [
  'README.md',
  'src/App.tsx',
  'scripts/test-internal-refs.mjs',
])
  assert.ok(
    files.includes(must),
    `git ls-files did not list ${must}: the scan would be partial`,
  )

// same rule as the firmware's tools/check_internal_codes.py
const CODE = /\b(?:DR|BUG|A|M|F)-\d+\b|(?<![a-z])bug_?\d{2,}|§/i
// the Doepfer module name, and SVG path data ("M-7 -4" is a moveto)
const ALLOWED = /Doepfer A-\d+|\bd="[^"]*"/g
const SELF = 'scripts/test-internal-refs.mjs'
const hits = files
  .filter((f) => f !== SELF)
  .flatMap((f) =>
    readFileSync(join(root, f), 'utf8')
      .split('\n')
      .flatMap((line, i) =>
        CODE.test(line.replace(ALLOWED, ''))
          ? [`${f}:${i + 1}: ${line.trim().slice(0, 100)}`]
          : [],
      ),
  )
assert.deepEqual(
  hits,
  [],
  `internal decision codes in the repo:\n  ${hits.join('\n  ')}`,
)
console.log(
  `ok - ${files.length} text files in the repo carry no internal decision code`,
)
