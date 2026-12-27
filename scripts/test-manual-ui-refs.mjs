// The tutorial names editor controls only through data-ctl (checked in the rendered editor by
// test-browser-manual-ui.mjs); every other UI label it prints must still exist in src/.
import assert from 'node:assert/strict'
import { readdirSync, readFileSync } from 'node:fs'
import { ICON_PATH } from '../src/icon-paths.js'
import { UI_ES } from '../src/utils/morphOptions.ts'
import { sourceFile, spanishFile } from './gen-docs-es.mjs'

// labels built from a template in src/: label → why it is not a literal (printed on every run)
const TEMPLATED = {
  'bind · N': 'modulation.tsx prints bind · <count>',
  'Flash over MIDI': 'flasher/routes.ts: Flash over <ROUTE_LABEL>',
  'Flash over ICSP': 'flasher/routes.ts: Flash over <ROUTE_LABEL>',
}
// a button glyph printed as text stands for a control without saying which one
const GLYPHS = ['🔗', '✎', '⧉', '✚', '↶']

const SRC = new URL('../src/', import.meta.url)
const src = readdirSync(SRC, { recursive: true })
  .filter((f) => /\.(tsx?|js)$/.test(f))
  .map((f) => readFileSync(new URL(f, SRC), 'utf8'))
  .join('\n')

function check(file) {
  const prose = readFileSync(file, 'utf8').replace(
    /<(script|style)\b[\s\S]*?<\/\1>/g,
    '',
  )
  const decode = (t) =>
    t.replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>')

  const ctls = [
    ...prose.matchAll(
      /<span class="(ui uictl|uictl)" ([^>]*)>([^<]*)<\/span>/g,
    ),
  ].map(([, cls, attrs, text]) => ({
    ctl: attrs.match(/data-ctl="([^"]*)"/)?.[1],
    icon: attrs.match(/data-icon="([^"]*)"/)?.[1] ?? null,
    title: attrs.match(/title="([^"]*)"/)?.[1] ?? null,
    text: cls === 'ui uictl' ? decode(text) : null,
  }))
  const ctlAttrs = (prose.match(/\sdata-ctl="/g) ?? []).length
  assert.ok(ctlAttrs > 0, 'the tutorial marks no editor control (data-ctl)')
  assert.equal(
    ctls.length,
    ctlAttrs,
    `${ctlAttrs} data-ctl attributes but ${ctls.length} read as <span class="uictl" …>: a reference written another way escapes the checks`,
  )
  const bad = ctls.filter(
    (c) =>
      !/^[a-z-]+:[^:|]+(\|[^:|]+)*$/.test(c.ctl ?? '') ||
      (c.icon === null) === (c.text === null) ||
      (c.icon !== null && !(c.icon in ICON_PATH)) ||
      (c.icon !== null && !c.title),
  )
  assert.deepEqual(
    bad.map((c) => c.ctl),
    [],
    'malformed control references: data-ctl="area:key[|key]", and either data-icon (a src/icon-paths.js name, with a title) or class="ui uictl" with the label',
  )

  const glyphs = GLYPHS.filter((g) => prose.includes(g))
  assert.deepEqual(
    glyphs,
    [],
    `button glyphs printed as text (use <span class="uictl" data-ctl=… data-icon=…>): ${glyphs.join(' ')}`,
  )

  const labels = [...prose.matchAll(/<span class="ui">([^<]*)<\/span>/g)].map(
    (m) => decode(m[1]),
  )
  assert.equal(
    labels.length,
    (prose.match(/<span class="ui">/g) ?? []).length,
    'a <span class="ui"> holds markup: its label escapes the checks',
  )
  // a control the tutorial already marks somewhere, named again unmarked (exact case: the card's Play is not ▶ play)
  const marked = new Set(ctls.flatMap((c) => [c.text, c.title]).filter(Boolean))
  const unmarked = [
    ...new Set(labels.filter((l) => l === '▶' || marked.has(l))),
  ]
  assert.deepEqual(
    unmarked,
    [],
    `editor controls named without data-ctl: ${unmarked.join(', ')}`,
  )
  const distinct = [...new Set(labels)]
  const gone = distinct.filter((l) => !(l in TEMPLATED) && !src.includes(l))
  assert.deepEqual(
    gone,
    [],
    `labels the tutorial prints that no file under src/ contains: ${gone.join(' | ')}`,
  )
  const stale = Object.keys(TEMPLATED).filter((l) => !distinct.includes(l))
  assert.deepEqual(
    stale,
    [],
    `TEMPLATED lists labels the tutorial no longer prints: ${stale}`,
  )
  for (const [l, why] of Object.entries(TEMPLATED))
    console.log(`  templated: ${l}: ${why}`)
  console.log(
    `ok - ${file.split('/').pop()} UI references: ${ctls.length} marked controls, ${labels.length} other labels (${distinct.length} distinct, ${distinct.length - Object.keys(TEMPLATED).length} found in src/, ${Object.keys(TEMPLATED).length} templated), no bare button glyphs`,
  )
  return { ctls, labels }
}

// both languages: the Spanish page must mark the same controls and print the same labels
const en = check(sourceFile('manual-doc'))
const es = check(spanishFile('manual-doc'))
// a label the editor itself translates (the morph menu) reads in Spanish on the Spanish page
const toEs = (l) => UI_ES.get(l) ?? l
assert.deepEqual(
  es,
  { ctls: en.ctls, labels: en.labels.map(toEs) },
  'manual-doc.es.html names other editor controls or labels than manual-doc.html',
)
