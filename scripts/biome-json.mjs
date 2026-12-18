// JSON the repo commits, in the formatter's own layout, so a regenerated file passes `yarn lint`.
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { writeFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'

const ROOT = fileURLToPath(new URL('..', import.meta.url))
export const BIOME = `${ROOT}node_modules/.bin/biome`

export const formatJson = (value, repoPath) => {
  const r = spawnSync(BIOME, ['format', `--stdin-file-path=${repoPath}`], {
    cwd: ROOT,
    input: `${JSON.stringify(value, null, 2)}\n`,
    encoding: 'utf8',
  })
  assert.equal(
    r.status,
    0,
    `biome format ${repoPath} failed:\n${r.stderr}${r.stdout}`,
  )
  assert.deepEqual(
    JSON.parse(r.stdout),
    value,
    `biome format changed the data of ${repoPath}`,
  )
  return r.stdout
}

export const writeJson = (url, value) =>
  writeFileSync(url, formatJson(value, fileURLToPath(url).slice(ROOT.length)))
