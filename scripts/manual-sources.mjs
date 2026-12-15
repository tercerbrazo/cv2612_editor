// The tutorial page and every file it loads, found by following its <link>, <script src> and imports.
import assert from 'node:assert/strict'
import { readdirSync, readFileSync } from 'node:fs'
import { dirname, join, relative, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { MANUAL_FILE } from '../src/use-hash-view.ts'

const PUBLIC = fileURLToPath(new URL('../public/', import.meta.url))
export const MANUAL_HTML = join(PUBLIC, MANUAL_FILE)
// the page's code and style sit in a folder named after it
export const MANUAL_DIR = MANUAL_HTML.replace(/\.html$/, '')

const local = (ref) => !/^[a-z]+:|^\/\//i.test(ref)
const read = (path) => {
  try {
    return readFileSync(path, 'utf8')
  } catch {
    assert.fail(
      `the tutorial loads ${relative(PUBLIC, path)}, which does not exist`,
    )
  }
}

export function manualSources() {
  const html = read(MANUAL_HTML)
  const css = [...html.matchAll(/<link rel="stylesheet" href="([^"]+)">/g)]
    .map((m) => m[1])
    .filter(local)
  const entries = [
    ...html.matchAll(/<script\b[^>]*\bsrc="([^"]+)"[^>]*><\/script>/g),
  ]
    .map((m) => m[1])
    .filter(local)
  const modules = new Map()
  // files a module fetches by URL: the worklet and the wasm
  const fetched = new Set()
  const visit = (path) => {
    if (modules.has(path)) return
    const text = read(path)
    modules.set(path, text)
    for (const m of text.matchAll(/^import\b[^'"]*['"]([^'"]+)['"]/gm))
      visit(resolve(dirname(path), m[1]))
    for (const m of text.matchAll(
      /new URL\(\s*['"]([^'"]+)['"],\s*import\.meta\.url\s*\)/g,
    )) {
      const ref = resolve(dirname(path), m[1])
      if (ref.endsWith('.js')) visit(ref)
      else {
        readFileSync(ref)
        fetched.add(ref)
      }
    }
  }
  for (const src of entries) visit(resolve(PUBLIC, src))
  const styles = new Map(
    css.map((href) => [resolve(PUBLIC, href), read(resolve(PUBLIC, href))]),
  )
  const loaded = new Set([...modules.keys(), ...styles.keys(), ...fetched])
  const onDisk = readdirSync(MANUAL_DIR).map((f) => join(MANUAL_DIR, f))
  const orphans = onDisk
    .filter((f) => !loaded.has(f))
    .map((f) => relative(PUBLIC, f))
  assert.deepEqual(
    orphans,
    [],
    `files in public/manual-doc/ the tutorial never loads: ${orphans}`,
  )
  return {
    html,
    modules,
    styles,
    fetched,
    text: [html, ...modules.values(), ...styles.values()].join('\n'),
  }
}
