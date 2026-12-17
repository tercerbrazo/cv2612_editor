/*
 * The /system page's invariants that a refactor can break silently:
 * the MIDI output selection reaches every view, a single sender owns the
 * rest-capture command, and the SPA redirect covers exactly the route.
 */
import assert from 'node:assert/strict'
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs'
import { join } from 'node:path'
import {
  ADMIN_HASH,
  MANUAL_FILE,
  MANUAL_PATH,
  manualSectionUrl,
  SYSTEM_PATH,
} from '../src/use-hash-view.ts'
import { manualSources } from './manual-sources.mjs'

const port = (id) => ({ id, name: id, state: 'connected', send() {} })
const outputs = new Map(
  ['port-a', 'port-b', 'port-c'].map((id) => [id, port(id)]),
)
Object.defineProperty(globalThis, 'navigator', {
  configurable: true,
  value: { requestMIDIAccess: async () => ({ outputs, inputs: new Map() }) },
})
globalThis.localStorage = {
  getItem: () => null,
  setItem() {},
  removeItem() {},
}
const { default: MidiIO } = await import('../src/midi-io.ts')
await new Promise((r) => setTimeout(r, 20))

const PUBLIC_PATHS = [SYSTEM_PATH, MANUAL_PATH]

import { CAPTURE_RESTS_VALUE } from '../src/monitor/calibration.ts'

let passed = 0
const ok = (name) => {
  passed++
  console.log(`ok - ${name}`)
}
const root = new URL('..', import.meta.url).pathname
const srcFiles = (dir) =>
  readdirSync(dir).flatMap((f) => {
    const p = join(dir, f)
    return statSync(p).isDirectory()
      ? srcFiles(p)
      : /\.(ts|tsx)$/.test(f)
        ? [p]
        : []
  })

{
  const seen = []
  const unsub = MidiIO.sub('midiOutSelected', ({ id }) => seen.push(id))
  MidiIO.chooseMidiOut('port-a')
  MidiIO.chooseMidiOut('port-a') // same: no event
  MidiIO.chooseMidiOut('port-b')
  unsub()
  MidiIO.chooseMidiOut('port-c') // unsubscribed: not seen
  assert.deepEqual(
    seen,
    ['port-a', 'port-b'],
    'every real change, and only those, is announced',
  )
  assert.equal(MidiIO.getMidiOutId(), 'port-c')
  ok('chooseMidiOut announces each change to every view (midiOutSelected)')
}

{
  const senders = srcFiles(join(root, 'src')).filter((f) =>
    /SET_CALIBRATION_STEP\s*,/.test(readFileSync(f, 'utf8')),
  )
  assert.deepEqual(
    senders.map((f) => f.slice(root.length)),
    ['src/monitor/stimuli.ts'],
    'rest capture must have one sender (sendCaptureRests); found others',
  )
  const body = readFileSync(join(root, 'src/monitor/stimuli.ts'), 'utf8')
  assert.match(
    body,
    /SET_CALIBRATION_STEP,\s*CAPTURE_RESTS_VALUE,?\s*\)/,
    'sender uses the named value',
  )
  assert.equal(CAPTURE_RESTS_VALUE, 9, 'firmware capture-all-rests step')
  ok('one rest-capture sender, using CAPTURE_RESTS_VALUE')
}

{
  const rules = readFileSync(join(root, 'public/_redirects'), 'utf8')
    .split('\n')
    .map((l) => l.trim())
    .filter((l) => l && !l.startsWith('#'))
    .map((l) => l.split(/\s+/))
  assert.ok(
    !rules.some(([from]) => from.includes('*')),
    'a wildcard turns missing assets into 200 HTML',
  )
  const froms = rules.map(([from]) => from).sort()
  const want = PUBLIC_PATHS.flatMap((p) => [p, `${p}/`]).sort()
  assert.deepEqual(
    froms,
    want,
    `_redirects must cover exactly ${PUBLIC_PATHS.join(', ')}`,
  )
  // unforced, Netlify serves a same-named file in public/ instead of the app
  assert.ok(
    rules.every(([, to, code]) => to === '/index.html' && code === '200!'),
    'every app route must be forced (200!)',
  )
  ok(
    `_redirects serves the app only at ${PUBLIC_PATHS.join(', ')} (and their trailing /)`,
  )
}

console.log(`\n${passed} passed`)

// the manual ships unfinished: it must say so on top
{
  const manual = readFileSync(
    new URL(`../public${MANUAL_FILE}`, import.meta.url),
    'utf8',
  )
  assert.match(
    manual,
    /id="wip-banner"[^>]*>[^<]*en construcción/,
    `${MANUAL_FILE} must carry the under-construction banner`,
  )
  // .shell is a two-column grid: a sibling of <main> becomes a grid cell
  assert.match(
    manual,
    /<main>\s*<div class="wip-banner"/,
    'the banner must be the first child of <main>',
  )
  console.log('manual banner ok')
}

// Workbox precache (cleanURLs) and Netlify both answer /x with public/x.html or public/x/index.html
{
  const pub = new URL('../public/', import.meta.url)
  const shadows = readdirSync(pub, { recursive: true })
    .filter((f) => String(f).endsWith('.html'))
    .map((f) => `/${String(f).replace(/(\/index)?\.html$/, '')}`)
    .filter((route) => PUBLIC_PATHS.includes(route))
  assert.deepEqual(shadows, [], `public/ files shadow app routes: ${shadows}`)
  assert.ok(
    existsSync(new URL(`.${MANUAL_FILE}`, pub)),
    `MANUAL_FILE ${MANUAL_FILE} must exist in public/`,
  )
  console.log('no public file shadows an app route')
}

// shareable sections: every heading has a unique id, and the copied link uses the editor's route
{
  const manual = manualSources().text
  const h3 = [...manual.matchAll(/<h3\b[^>]*>/g)].map((m) => m[0])
  assert.ok(h3.length > 30, `only ${h3.length} h3 found`)
  const missing = h3.filter((tag) => !/\sid="/.test(tag))
  assert.deepEqual(missing, [], 'every h3 needs an id to be linkable')
  const ids = [...manual.matchAll(/\sid="([^"]+)"/g)].map((m) => m[1])
  const dup = ids.filter((id, i) => ids.indexOf(id) !== i)
  assert.deepEqual(dup, [], `duplicate ids break section links: ${dup}`)
  assert.equal(
    manual.match(/const MANUAL_ROUTE = '([^']+)'/)?.[1],
    MANUAL_PATH,
    'the manual copies links to MANUAL_PATH',
  )

  assert.equal(manualSectionUrl('/manual', '', '#mod'), '/manual#mod')
  assert.equal(manualSectionUrl('/manual/', '#chip', '#mod'), '/manual#mod')
  assert.equal(
    manualSectionUrl('/manual', ADMIN_HASH, '#mod'),
    null,
    'admin mode keeps #admin',
  )
  assert.equal(
    manualSectionUrl('/system', '', '#mod'),
    null,
    'only on the manual tab',
  )
  assert.equal(
    manualSectionUrl('/manual', '', ADMIN_HASH),
    null,
    'the manual cannot turn admin on',
  )
  assert.equal(manualSectionUrl('/manual', '', 'javascript:alert(1)'), null)
  assert.equal(manualSectionUrl('/manual', '', 42), null)
  console.log(`section links: ${h3.length} h3 with unique ids, relay rules ok`)
}

// tooltips come only from TooltipLayer: one drawn inside its element inherits that element's
// filter and opacity, is clipped by scrolling lists, and anchors wherever the nearest positioned ancestor is
{
  const css = readFileSync(
    new URL('../src/styles.sass', import.meta.url),
    'utf8',
  )
  const lines = css.split('\n').map((l, i) => [i + 1, l.trim()])
  const keyed = lines.filter(([, l]) => /\[(data-)?title[~|^$*]?=/.test(l))
  assert.deepEqual(
    keyed,
    [],
    `selectors keyed on tooltip text: ${keyed.map(([n, l]) => `styles.sass:${n} ${l}`)}`,
  )
  const drawn = lines.filter(([, l]) =>
    /attr\((data-)?title\)|\[(data-)?title\][^\n]*:(:)?(after|before)/.test(l),
  )
  assert.deepEqual(
    drawn,
    [],
    `tooltips drawn in css instead of TooltipLayer: ${drawn.map(([n, l]) => `styles.sass:${n} ${l}`)}`,
  )
  const app = readFileSync(new URL('../src/App.tsx', import.meta.url), 'utf8')
  assert.equal(
    app.match(/<TooltipLayer\s*\/>/g)?.length,
    1,
    'App mounts TooltipLayer exactly once',
  )
  console.log('tooltips: one layer, none drawn in css or keyed on their text')
}
