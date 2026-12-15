// Diagram hygiene in the manual: every arrowhead comes from one shared set, and a connector
// carrying a head is a single stroke (a marker-end on a multi-M path only tips the last piece).
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'

const html = readFileSync(
  new URL('../public/manual-doc.html', import.meta.url),
  'utf8',
)

const shared = html.match(/<svg class="arrow-defs"[\s\S]*?<\/svg>/)
assert.ok(shared, 'the shared arrow <svg class="arrow-defs"> is missing')
const ids = [...shared[0].matchAll(/<marker id="([^"]+)"/g)].map((m) => m[1])
assert.ok(ids.length >= 5, `shared arrow set has ${ids.length} markers`)

const markers = [...html.matchAll(/<marker id="([^"$]+)"/g)].map((m) => m[1])
assert.deepEqual(
  markers,
  ids,
  `markers defined outside the shared set: ${markers.filter((m) => !ids.includes(m))}`,
)
assert.equal(
  (html.match(/<marker id="\$\{/g) ?? []).length,
  0,
  'a script generates its own <marker>',
)

const refs = [
  ...html.matchAll(/marker-(?:end|start|mid)="url\(#([^)]+)\)"/g),
].map((m) => m[1])
assert.ok(
  refs.length >= 15,
  `only ${refs.length} arrow references found; the scan is not reading the diagrams`,
)
const unknown = refs.filter((r) => !ids.includes(r))
assert.deepEqual(
  unknown,
  [],
  `arrows pointing at markers that do not exist: ${unknown}`,
)

const tipped = [
  ...html.matchAll(/<path\b[^>]*\bd="([^"]*)"[^>]*marker-end=/g),
].map((m) => m[1])
const split = tipped.filter((d) => (d.match(/M/gi) ?? []).length !== 1)
assert.deepEqual(
  split,
  [],
  `a path with an arrowhead has several pieces; only the last gets a head: ${split}`,
)

console.log(
  `ok - manual: ${refs.length} arrows, all from the ${ids.length} shared markers; ${tipped.length} tipped paths, each one stroke`,
)
