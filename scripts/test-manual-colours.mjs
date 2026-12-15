// The tutorial's colours derive from the editor's tokens (#theme-tokens) and the firmware's (#fw-style):
// a colour typed by hand into manual.css or a lab module drifts from the editor the day the palette changes.
import assert from 'node:assert/strict'
import { basename } from 'node:path'
import { manualSources } from './manual-sources.mjs'

const { modules, styles } = manualSources()

// the audio engine draws nothing
const SKIP = new Set(['opn2.js', 'audio.js'])
// the only literals allowed: LED channels at full scale, what the hardware lights
const ALLOWED = {
  'led-mix.js': {
    'rgb(0,255,255)': 'LED channels at full scale: what the hardware lights',
    'rgb(255,0,0)': 'LED channels at full scale',
    'rgb(255,0,255)': 'LED channels at full scale',
    'rgb(0,255,0)': 'LED channels at full scale',
    'rgb(255,255,0)': 'LED channels at full scale',
    'rgb(0,0,255)': 'LED channels at full scale',
  },
}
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
