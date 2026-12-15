// The repo is public: internal decision codes ("DR-" and a number) mean nothing to a reader, say the decision instead.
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

const CODE = /\bDR-\d+/
const hits = files.flatMap((f) =>
  readFileSync(join(root, f), 'utf8')
    .split('\n')
    .flatMap((line, i) =>
      CODE.test(line) ? [`${f}:${i + 1}: ${line.trim().slice(0, 100)}`] : [],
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
