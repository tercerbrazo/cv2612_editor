// src/_theme.sass is the only file where a colour is typed. Sass @uses it, TS imports src/theme.gen.ts,
// vite.config.mts and the tutorial's #theme-tokens read it; a literal anywhere else drifts on the next palette change.
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { manualSources } from './manual-sources.mjs'
import { readTheme, THEME_TS, themeTs } from './theme.mjs'

const root = new URL('..', import.meta.url).pathname
const theme = readTheme()
assert.ok(
  ['black', 'white', 'primary'].every((n) => n in theme),
  `_theme.sass lost a base token: ${Object.keys(theme)}`,
)
assert.equal(
  readFileSync(THEME_TS, 'utf8'),
  themeTs(theme),
  'src/theme.gen.ts is stale: run node scripts/gen-theme.mjs',
)
const tokens = readFileSync(join(root, 'public/manual-doc.html'), 'utf8').match(
  /<style id="theme-tokens">:root \{ (.*?)\}<\/style>/,
)?.[1]
assert.equal(
  tokens,
  Object.entries(theme)
    .map(([n, v]) => `--${n}: ${v}; `)
    .join(''),
  "the tutorial's #theme-tokens differ from _theme.sass: run the firmware's gen_manual_data.py --inject",
)

const BINARY = /\.(png|jpe?g|gif|ico|wasm|hex|syx|woff2?|zip)$/i
// the palette and what is generated from it (checked above), third-party code, and this file's allow-list
const SKIP = new Set([
  'src/_theme.sass',
  'src/theme.gen.ts',
  'yarn.lock',
  'scripts/test-colours.mjs',
])
const THIRD_PARTY = /^vendor\//
// hardware LED output, not theme: what the module lights, which the tutorial shows as a swatch
const ALLOWED = {
  'public/manual-doc/led-mix.js': [
    'rgb(0,255,255)',
    'rgb(255,0,0)',
    'rgb(255,0,255)',
    'rgb(0,255,0)',
    'rgb(255,255,0)',
    'rgb(0,0,255)',
  ],
  // LED event colours (CRC ok/fail, save, activity): the firmware's fw-style does not export them yet
  'public/manual-doc.html': [
    'rgb(0,255,0)',
    'rgb(255,0,0)',
    'rgb(255,255,0)',
    'rgb(200,200,200)',
  ],
}
// generated from the firmware, checked by its gen_manual_data.py --check
const GENERATED_BLOCKS =
  /<style id="(?:theme-tokens|fw-style)">[\s\S]*?<\/style>|<script id="fw-data"[\s\S]*?<\/script>/g
const LITERAL =
  /(?<!href=")#[0-9a-f]{3,8}\b|\b(?:rgba?|hsla?)\(\s*[\d.]+[^)]*\)/gi
const blank = (t) => t.replace(/[^\n]/g, ' ')

const files = execFileSync(
  'git',
  ['ls-files', '-z', '--cached', '--others', '--exclude-standard'],
  { cwd: root, encoding: 'utf8' },
)
  .split('\0')
  .filter((f) => f && !BINARY.test(f) && !SKIP.has(f) && !THIRD_PARTY.test(f))
const must = [
  'src/styles.sass',
  'src/monitor/monitor.sass',
  'src/monitor/charts.ts',
  'vite.config.mts',
  'public/manual-doc/manual.css',
]
for (const f of must)
  assert.ok(files.includes(f), `the scan skipped ${f}: it would be partial`)
// the tutorial's own modules, found by following the page, must all be in the scan
for (const path of [...manualSources().modules.keys()])
  assert.ok(files.includes(path.slice(root.length)), `the scan skipped ${path}`)

const bad = []
const used = new Map()
for (const f of files) {
  let src = readFileSync(join(root, f), 'utf8')
  if (f.endsWith('.html')) src = src.replace(GENERATED_BLOCKS, blank)
  // a CSS comment may cite a value
  if (/\.(css|sass)$/.test(f)) src = src.replace(/\/\*[\s\S]*?\*\//g, blank)
  for (const m of src.matchAll(LITERAL)) {
    const lit = m[0].toLowerCase().replace(/\s+/g, '')
    if (ALLOWED[f]?.includes(lit)) used.set(`${f} ${lit}`, true)
    else bad.push(`${f}:${src.slice(0, m.index).split('\n').length} ${m[0]}`)
  }
  // scene and LED colours are for swatches; text coloured with them fails contrast on the dark ground
  for (const m of src.matchAll(/style="color:\s*\$\{/g))
    bad.push(
      `${f}:${src.slice(0, m.index).split('\n').length} text coloured from data; use a .sw swatch`,
    )
}
const stale = Object.entries(ALLOWED).flatMap(([f, l]) =>
  l.filter((lit) => !used.has(`${f} ${lit}`)).map((lit) => `${f} ${lit}`),
)
assert.deepEqual(stale, [], 'allow-list entries that match nothing: drop them')
assert.deepEqual(
  bad,
  [],
  `colour literals outside src/_theme.sass:\n  ${bad.join('\n  ')}`,
)
console.log(
  `ok - colours: ${files.length} files carry no literal; ${Object.keys(theme).length} tokens in _theme.sass, theme.gen.ts and #theme-tokens in step`,
)
