// Popups take Escape through src/escape.ts: a listener of their own would close the popup and
// also fire whatever sits under it (the patch grid's hold and selection).
import assert from 'node:assert/strict'
import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'

const OWNER = join('src', 'escape.ts')
// with no popup open, the patch grid stops a hold and drops back to one cell
const FALLBACK = join('src', 'patch.tsx')
const files = readdirSync('src', { recursive: true })
  .filter((f) => /\.tsx?$/.test(f))
  .map((f) => join('src', f))
assert.ok(files.includes(OWNER) && files.includes(FALLBACK), 'both files read')
assert.ok(files.length > 50, `read ${files.length} .ts/.tsx files`)
const stray = files
  .filter((f) => f !== OWNER && f !== FALLBACK)
  .flatMap((f) =>
    readFileSync(f, 'utf8')
      .split('\n')
      .map((line, i) => [f, i + 1, line])
      .filter(([, , l]) =>
        /['"`]Escape['"`]|['"`]Esc['"`]|keyCode\s*===?\s*27/.test(l),
      ),
  )
assert.deepEqual(
  stray.map(([f, n, l]) => `${f}:${n} ${l.trim()}`),
  [],
  'a popup reads Escape itself instead of usePopupEscape/useNoticeEscape',
)
assert.equal(
  readFileSync(OWNER, 'utf8').match(/'Escape'/g)?.length,
  1,
  'escape.ts holds the one Escape listener',
)
console.log(
  `ok - one Escape: ${files.length} .ts/.tsx files, only escape.ts and the patch grid read it`,
)
