// Every × in the UI is an XButton: a hand-written one would drift in look and gesture.
import assert from 'node:assert/strict'
import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'

const files = readdirSync('src', { recursive: true })
  .filter((f) => f.endsWith('.tsx'))
  .map((f) => join('src', f))
assert.ok(files.length > 20, `read ${files.length} .tsx files`)
const stray = files
  .filter((f) => f !== join('src', 'x-button.tsx'))
  .flatMap((f) =>
    readFileSync(f, 'utf8')
      .split('\n')
      .map((line, i) => [f, i + 1, line])
      .filter(([, , l]) => /^\s*[×xX✕✖]\s*$|>\s*[×✕✖]\s*</.test(l)),
  )
assert.deepEqual(
  stray.map(([f, n, l]) => `${f}:${n} ${l.trim()}`),
  [],
  'a bare × button outside XButton',
)
assert.equal(
  readFileSync('src/x-button.tsx', 'utf8').match(/^(?!\s*\/\/).*×/gm)?.length,
  1,
  'XButton holds the glyph',
)
console.log(`ok - one ×: ${files.length} .tsx files, only XButton draws it`)
