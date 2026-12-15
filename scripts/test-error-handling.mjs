// Errors the app ignores say why, and an error's text is formatted in one place (src/utils/errorText.ts).
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'

const root = new URL('..', import.meta.url).pathname
const files = execFileSync(
  'git',
  ['ls-files', '--cached', '--others', '--exclude-standard', 'src'],
  { cwd: root, encoding: 'utf8' },
)
  .split('\n')
  .filter((p) => /\.(ts|tsx|js)$/.test(p) && !p.endsWith('.gen.ts'))
assert.ok(
  files.includes('src/utils/errorText.ts'),
  'git ls-files missed src/: nothing was scanned',
)

// rewritten by the open on-module branch; it keeps a local copy until then
const PENDING = new Set(['src/flasher/FirmwareFlasher.tsx'])

const hits = (re) =>
  files.flatMap((p) =>
    readFileSync(join(root, p), 'utf8')
      .split('\n')
      .flatMap((line, i) => (re.test(line) ? [`${p}:${i + 1}`] : [])),
  )

let n = 0
const ok = (name, fn) => {
  fn()
  n++
  console.log(`ok - ${name}`)
}

ok(
  `no placeholder comment stands in for a reason (${files.length} files)`,
  () =>
    assert.deepEqual(hits(/\/\*\s*\*\//), [], 'write why the error is ignored'),
)

const formatted = hits(/instanceof Error\s*\?\s*\w+\.message\s*:\s*String\(/)
ok('errorText is the only formatter of an unknown error', () =>
  assert.deepEqual(
    formatted.filter(
      (h) =>
        !h.startsWith('src/utils/errorText.ts') &&
        !PENDING.has(h.split(':')[0]),
    ),
    [],
    'import errorText from src/utils/errorText.ts',
  ),
)
ok('the formatter itself was found, so the scan reads source', () =>
  assert.ok(formatted.some((h) => h.startsWith('src/utils/errorText.ts'))),
)
console.log(
  `  exempt until the on-module branch lands: ${[...PENDING].join(', ')}`,
)

console.log(`\n${n} error-handling checks passed`)
