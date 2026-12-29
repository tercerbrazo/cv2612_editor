// The panel list: each control reads its normal use first and, on its last line, its use with the button held.
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { manualSources } from './manual-sources.mjs'

const { html, styles } = manualSources()
const TAG = '<b class="shift">SHIFT</b>'
// what the firmware remaps while hold_active: the PATCH dial, the trimmers, the LED, and frozen X/Y/Z
const SHIFTED = ['c2', 'c3', 'c4', 'c5', 'c6', 'c7', 'c8', 'c9']
const CONTROLS = 15

const section = (id) => {
  const m = html.match(new RegExp(`<section id="${id}">([\\s\\S]*?)</section>`))
  assert.ok(m, `the manual lost <section id="${id}">`)
  return m[1]
}
const panel = section('panel')

const legends = panel.match(/<p class="shift-key">[\s\S]*?<\/p>/g) ?? []
assert.equal(
  legends.length,
  1,
  `#panel needs exactly one SHIFT legend, found ${legends.length}`,
)
assert.ok(
  legends[0].startsWith(`<p class="shift-key">${TAG}`),
  `the legend must open with the SHIFT tag: ${legends[0]}`,
)
assert.ok(
  panel.indexOf(legends[0]) < panel.indexOf('<ol class="ctl">'),
  'the SHIFT legend must sit above the control list',
)

const items = [...panel.matchAll(/<li id="(c\d+)">([\s\S]*?)<\/li>/g)].map(
  (m) => ({ id: m[1], body: m[2] }),
)
assert.equal(
  items.length,
  CONTROLS,
  `parsed ${items.length} controls in #panel, the panel has ${CONTROLS}`,
)

const lines = items.flatMap(({ id, body }) =>
  [...body.matchAll(/<p class="sh"[^>]*>([\s\S]*?)<\/p>/g)].map((m) => ({
    id,
    body,
    text: m[1],
    whole: m[0],
  })),
)
assert.deepEqual(
  lines.map((l) => l.id),
  SHIFTED,
  'controls with a SHIFT line differ from what the firmware remaps while the button is held',
)
for (const l of lines) {
  assert.ok(
    l.text.startsWith(TAG),
    `${l.id}: a SHIFT line must open with the SHIFT tag: ${l.whole}`,
  )
  assert.ok(
    l.body.trimEnd().endsWith(`${l.whole}</div>`),
    `${l.id}: the SHIFT line goes last, after the normal use`,
  )
}

const tagsInList = (panel.match(/<b class="shift">/g) ?? []).length
const expected = legends.length + lines.length + 1 // + the button naming itself
assert.equal(
  tagsInList,
  expected,
  `#panel carries ${tagsInList} SHIFT tags, expected ${expected}: an unmarked or stray SHIFT line`,
)
assert.ok(
  !/Con el botón/.test(panel),
  '#panel still labels a line "Con el botón" instead of the SHIFT tag',
)
assert.ok(
  !/<th>Con el botón apretado<\/th>/.test(section('config')),
  '#config still heads its table "Con el botón apretado" instead of the SHIFT tag',
)

const drawing = panel.match(/<svg viewBox="-40 0 480 1285"[\s\S]*?<\/svg>/)?.[0]
assert.ok(drawing, '#panel lost its drawing')
const callouts = [...drawing.matchAll(/<a href="#(c\d+)">/g)].map((m) => m[1])
assert.deepEqual(
  callouts,
  items.map((i) => i.id),
  "the drawing's numbered callouts differ from the control list",
)
assert.ok(
  /font-family="var\(--f-panel\)"/.test(drawing),
  'the panel drawing must letter with --f-panel',
)
// the editor header's CV2612 is the panel's own lettering: every glyph cut from this drawing
const name = readFileSync(
  new URL('../public/cv2612-name.svg', import.meta.url),
  'utf8',
)
const glyphs = [...name.matchAll(/ d="([^"]+)"/g)].map((m) => m[1])
assert.equal(
  glyphs.length,
  'CV2612'.length,
  'cv2612-name.svg must hold one path per letter of CV2612',
)
for (const d of glyphs)
  assert.ok(
    drawing.includes(` d="${d}"`),
    `cv2612-name.svg has a glyph the panel drawing does not: ${d.slice(0, 40)}`,
  )
assert.equal(
  (html.match(/data:image\/png;base64/g) ?? []).length,
  0,
  'an inline PNG in the manual: the brand mark is logo.svg',
)

const css = [...styles.values()].join('\n')
assert.match(
  css,
  /--shift:\s*var\(--[a-z-]+\)/,
  'manual.css must define --shift from a theme token',
)
assert.match(
  css,
  /\.shift\s*\{[^}]*background:\s*var\(--shift\)/,
  'the SHIFT tag must be painted with --shift',
)
assert.match(css, /--f-panel:\s*"Rubik"/, 'manual.css must define --f-panel')

console.log(
  `ok - manual panel: ${items.length} controls, ${lines.length} SHIFT lines (${lines.map((l) => l.id).join(' ')}), one legend`,
)
