// Every user-facing editor surface is explained in the tutorial: each System panel and each
// Patch/Instrument bar action carries a data-ui marker on the text that explains it.
import assert from 'node:assert/strict'
import { readdirSync, readFileSync } from 'node:fs'
import { TITLE } from '../src/section-actions.ts'

// surfaces the tutorial leaves out on purpose: id → reason (printed on every run)
const LEFT_OUT = {
  'tuning-check': 'admin-only (#admin) until measured on a real module',
}

const SRC = new URL('../src/', import.meta.url)
const sources = readdirSync(SRC, { recursive: true })
  .filter((f) => /\.tsx?$/.test(f))
  .map((f) => [f, readFileSync(new URL(f, SRC), 'utf8')])

const panels = sources.flatMap(([, text]) =>
  [...text.matchAll(/<Panel\s+id="([^"]+)"/g)].map((m) => m[1]),
)
const panelTags = sources.reduce(
  (n, [, text]) => n + (text.match(/<Panel\b/g) ?? []).length,
  0,
)
assert.equal(
  panels.length,
  panelTags,
  `${panelTags} <Panel> tags but ${panels.length} ids read: a panel without a literal id escapes this check`,
)
assert.ok(panels.length > 0, 'no <Panel id=…> found under src/')

const titleText = readFileSync(new URL('section-actions.ts', SRC), 'utf8')
const block = titleText.match(/export const TITLE = \{([\s\S]*?)\n\} as const/)
assert.ok(block, 'src/section-actions.ts lost its TITLE map')
const actions = [...block[1].matchAll(/^ {2}(\w+):/gm)].map((m) => m[1])
assert.deepEqual(
  actions.toSorted(),
  Object.keys(TITLE).toSorted(),
  'the TITLE keys read from the text differ from the imported TITLE',
)

const surfaces = [...panels, ...actions]
assert.equal(
  new Set(surfaces).size,
  surfaces.length,
  `a panel id repeats an action name: ${surfaces}`,
)

const html = readFileSync(
  new URL('../public/manual-doc.html', import.meta.url),
  'utf8',
)
const marked = new Set(
  [...html.matchAll(/\sdata-ui="([^"]+)"/g)].flatMap((m) => m[1].split(/\s+/)),
)
const missing = surfaces.filter((s) => !(s in LEFT_OUT) && !marked.has(s))
assert.deepEqual(
  missing,
  [],
  `editor surfaces the tutorial never explains (add data-ui="…" to the text that does, or list them in LEFT_OUT with a reason): ${missing.join(', ')}`,
)
const stale = [...marked].filter((s) => !surfaces.includes(s))
assert.deepEqual(
  stale,
  [],
  `data-ui markers naming no editor surface: ${stale}`,
)
const leftStale = Object.keys(LEFT_OUT).filter((s) => !surfaces.includes(s))
assert.deepEqual(
  leftStale,
  [],
  `LEFT_OUT names no editor surface: ${leftStale}`,
)

for (const [id, why] of Object.entries(LEFT_OUT))
  console.log(`  left out: ${id}: ${why}`)
console.log(
  `ok - manual coverage: ${panels.length} panels and ${actions.length} bar actions, ${surfaces.length - Object.keys(LEFT_OUT).length} explained, ${Object.keys(LEFT_OUT).length} left out on purpose`,
)
