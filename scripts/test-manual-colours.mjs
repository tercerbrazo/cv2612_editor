// The tutorial's colours derive from the editor's tokens (#theme-tokens) and the firmware's (#fw-style):
// a colour typed by hand into manual.css or a lab module drifts from the editor the day the palette changes.
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { basename } from 'node:path'
import { manualSources } from './manual-sources.mjs'

const { modules, styles } = manualSources()
const editorSass = readFileSync(
  new URL('../src/styles.sass', import.meta.url),
  'utf8',
).toLowerCase()

// the audio engine draws nothing
const SKIP = new Set(['opn2.js', 'audio.js'])
// the only literals allowed, each named once in manual.css; every other colour is var() or color-mix() of a token
const ALLOWED = {
  'manual.css': {
    '#ff5252': 'the editor red (styles.sass): X, errors, feedback',
    '#81e5ff': 'the editor "connected" cyan (styles.sass): MIDI',
    '#e8b23a': 'the editor warning amber (styles.sass)',
    '#7b9bff': 'Z on dark: the editor has no blue that reads on #222 (6:1)',
    '#1f8a4c': 'the real PATCH knob, in drawings of the panel',
    '#25995a': 'the real PATCH knob, highlight',
  },
  'led-mix.js': {
    'rgb(0,255,255)': 'LED channels at full scale: what the hardware lights',
    'rgb(255,0,0)': 'LED channels at full scale',
    'rgb(255,0,255)': 'LED channels at full scale',
    'rgb(0,255,0)': 'LED channels at full scale',
    'rgb(255,255,0)': 'LED channels at full scale',
    'rgb(0,0,255)': 'LED channels at full scale',
  },
}
const FROM_EDITOR = ['#ff5252', '#81e5ff', '#e8b23a']
for (const c of FROM_EDITOR)
  assert.ok(
    editorSass.includes(c),
    `${c} is allowed as "the editor's", but src/styles.sass no longer uses it`,
  )

const LITERAL = /#[0-9a-f]{3,8}\b|\b(?:rgba?|hsla?)\(\s*[\d.]+[^)]*\)/gi
const files = [...styles, ...modules].filter(([p]) => !SKIP.has(basename(p)))
const bad = []
let scanned = 0
for (const [path, raw] of files) {
  scanned++
  const name = basename(path)
  // a comment may cite a value; blanking keeps line numbers
  const src = name.endsWith('.css')
    ? raw.replace(/\/\*[\s\S]*?\*\//g, (c) => c.replace(/[^\n]/g, ' '))
    : raw
  const allowed = ALLOWED[name] ?? {}
  const seen = new Map()
  for (const m of src.matchAll(LITERAL)) {
    const lit = m[0].toLowerCase().replace(/\s+/g, '')
    if (lit in allowed) seen.set(lit, (seen.get(lit) ?? 0) + 1)
    else {
      const line = src.slice(0, m.index).split('\n').length
      bad.push(`${name}:${line} ${m[0]}`)
    }
  }
  if (name === 'manual.css')
    for (const [lit, n] of seen)
      assert.equal(n, 1, `${lit} appears ${n}× in manual.css: name it once`)
  for (const lit of Object.keys(allowed))
    assert.ok(
      seen.has(lit),
      `allow-list entry ${name} ${lit} matches nothing: drop it`,
    )
  // scene and LED colours are for swatches; text coloured with them fails contrast on the dark ground
  for (const m of src.matchAll(/style="color:\s*\$\{/g))
    bad.push(
      `${name}:${src.slice(0, m.index).split('\n').length} text coloured from data; use a .sw swatch`,
    )
}
assert.deepEqual(
  bad,
  [],
  `colour literals outside the allow-list:\n  ${bad.join('\n  ')}`,
)
assert.ok(
  scanned >= 10 && files.some(([p]) => p.endsWith('manual.css')),
  `scanned ${scanned} files: the scan is not following the page`,
)
console.log(
  `ok - tutorial colours: ${scanned} files, no literals beyond the ${Object.values(ALLOWED).reduce((n, o) => n + Object.keys(o).length, 0)} allowed`,
)
