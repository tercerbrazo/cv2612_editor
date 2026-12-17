// The tutorial page is markup and prose: code lives in public/manual-doc/*.js, style in manual.css.
import assert from 'node:assert/strict'
import { relative } from 'node:path'
import { MANUAL_DIR, manualSources } from './manual-sources.mjs'

const { html, modules, styles } = manualSources()

// inline blocks the page may keep: data the generator writes, and the embed check that must run before paint
const INLINE_SCRIPTS = { 'fw-data': 'application/json' }
const EMBED_CHECK_MAX = 120
const INLINE_STYLES = ['fw-style', 'theme-tokens']

const scripts = [
  ...html.matchAll(/<script\b([^>]*)>([\s\S]*?)<\/script>/g),
].filter((m) => !/\bsrc=/.test(m[1]))
const named = scripts.filter((m) => /\bid="/.test(m[1]))
for (const [, attrs] of named) {
  const id = attrs.match(/\bid="([^"]+)"/)[1]
  assert.ok(
    id in INLINE_SCRIPTS,
    `inline <script id="${id}">: page code belongs in public/manual-doc/`,
  )
  assert.ok(
    attrs.includes(`type="${INLINE_SCRIPTS[id]}"`),
    `<script id="${id}"> must stay type="${INLINE_SCRIPTS[id]}" (data, not code)`,
  )
}
const anonymous = scripts.filter((m) => !/\bid="/.test(m[1]))
assert.ok(
  anonymous.length <= 1,
  `${anonymous.length} unnamed inline <script> blocks; only the embed check may stay inline`,
)
for (const [, , body] of anonymous)
  assert.ok(
    body.length <= EMBED_CHECK_MAX,
    `an inline <script> of ${body.length} chars: page code belongs in public/manual-doc/`,
  )

const blocks = [...html.matchAll(/<style\b([^>]*)>/g)].map(
  (m) => m[1].match(/\bid="([^"]+)"/)?.[1] ?? '(no id)',
)
const stray = blocks.filter((id) => !INLINE_STYLES.includes(id))
assert.deepEqual(
  stray,
  [],
  `inline <style> blocks ${stray}: hand-written CSS belongs in public/manual-doc/manual.css`,
)
assert.deepEqual(
  blocks.sort(),
  [...INLINE_STYLES].sort(),
  'the generator needs both of its <style> blocks',
)

// one AudioContext, made in audio.js: a lab with its own context would hear none of the shared worklet
const contexts = [...modules].flatMap(([path, src]) =>
  (src.match(/new AudioContext\b/g) ?? []).map(() =>
    relative(MANUAL_DIR, path),
  ),
)
assert.deepEqual(
  [...new Set(contexts)],
  ['audio.js'],
  `AudioContext made in ${contexts}: labs take audio.js's chipContext()`,
)

// a lab sounds only through audio.js, which levels every sound: no other module reaches a node or a port
const SOUND_BYPASS =
  /\bAudioWorkletNode\b|\.port\b|\bcreate(Oscillator|Gain|BufferSource)\b|\.connect\(/
const bypass = [...modules]
  .filter(([path]) => !/\/(audio|chip-worklet)\.js$/.test(path))
  .flatMap(([path, src]) =>
    src
      .split('\n')
      .map((line, i) => [line, i + 1])
      .filter(([line]) => SOUND_BYPASS.test(line))
      .map(([, n]) => `${relative(MANUAL_DIR, path)}:${n}`),
  )
assert.deepEqual(
  bypass,
  [],
  `sound outside audio.js (it would skip the levelling): ${bypass}`,
)
const audioJs = [...modules.keys()].filter((p) => p.endsWith('/audio.js'))
assert.equal(audioJs.length, 1, 'the scan must reach audio.js')

// a button its script labels later is an empty box until then (and in every audit that runs first)
const buttons = [...html.matchAll(/<button\b[^>]*>([\s\S]*?)<\/button>/g)]
const blank = buttons
  .filter(
    (m) => !m[1].replace(/<[^>]*>/g, '').trim() && !/aria-label=/.test(m[0]),
  )
  .map((m) => m[0].slice(0, 80))
assert.deepEqual(blank, [], 'buttons shipped without a label')
assert.ok(buttons.length > 10, `scanned ${buttons.length} buttons`)

assert.ok(
  modules.size >= 10 && styles.size === 1,
  `loaded ${modules.size} modules and ${styles.size} stylesheets: the scan is not following the page`,
)
console.log(
  `ok - tutorial: ${modules.size} modules and ${styles.size} stylesheet from ${relative(process.cwd(), MANUAL_DIR)}/, ${named.length + anonymous.length} inline scripts, ${blocks.length} generated style blocks`,
)
