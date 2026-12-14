/*
 * The /system page's invariants that a refactor can break silently:
 * the MIDI output selection reaches every view, a single sender owns the
 * rest-capture command, and the SPA redirect covers exactly the route.
 */
import assert from 'node:assert/strict'
import { existsSync, readFileSync, readdirSync, statSync } from 'node:fs'
import { join } from 'node:path'
import MidiIO from '../src/midi-io.ts'
import { MANUAL_FILE, MANUAL_PATH, SYSTEM_PATH } from '../src/use-hash-view.ts'

const PUBLIC_PATHS = [SYSTEM_PATH, MANUAL_PATH]
import { CAPTURE_RESTS_VALUE } from '../src/monitor-calibration.ts'

let passed = 0
const ok = (name) => {
  passed++
  console.log(`ok - ${name}`)
}
const root = new URL('..', import.meta.url).pathname
const srcFiles = (dir) =>
  readdirSync(dir).flatMap((f) => {
    const p = join(dir, f)
    return statSync(p).isDirectory() ? srcFiles(p) : /\.(ts|tsx)$/.test(f) ? [p] : []
  })

{
  const seen = []
  const unsub = MidiIO.sub('midiOutSelected', ({ id }) => seen.push(id))
  MidiIO.setMidiOutId('port-a')
  MidiIO.setMidiOutId('port-a') // same: no event
  MidiIO.setMidiOutId('port-b')
  unsub()
  MidiIO.setMidiOutId('port-c') // unsubscribed: not seen
  assert.deepEqual(seen, ['port-a', 'port-b'], 'every real change, and only those, is announced')
  assert.equal(MidiIO.getMidiOutId(), 'port-c')
  ok('setMidiOutId announces each change to every view (midiOutSelected)')
}

{
  const senders = srcFiles(join(root, 'src')).filter((f) =>
    /SET_CALIBRATION_STEP\s*,/.test(readFileSync(f, 'utf8')),
  )
  assert.deepEqual(
    senders.map((f) => f.slice(root.length)),
    ['src/monitor-stimuli.ts'],
    'rest capture must have one sender (sendCaptureRests); found others',
  )
  const body = readFileSync(join(root, 'src/monitor-stimuli.ts'), 'utf8')
  assert.match(body, /SET_CALIBRATION_STEP,\s*CAPTURE_RESTS_VALUE\)/, 'sender uses the named value')
  assert.equal(CAPTURE_RESTS_VALUE, 9, 'firmware capture-all-rests step')
  ok('one rest-capture sender, using CAPTURE_RESTS_VALUE')
}

{
  const rules = readFileSync(join(root, 'public/_redirects'), 'utf8')
    .split('\n')
    .map((l) => l.trim())
    .filter((l) => l && !l.startsWith('#'))
    .map((l) => l.split(/\s+/))
  assert.ok(!rules.some(([from]) => from.includes('*')), 'a wildcard turns missing assets into 200 HTML')
  const froms = rules.map(([from]) => from).sort()
  const want = PUBLIC_PATHS.flatMap((p) => [p, `${p}/`]).sort()
  assert.deepEqual(froms, want, `_redirects must cover exactly ${PUBLIC_PATHS.join(', ')}`)
  // unforced, Netlify serves a same-named file in public/ instead of the app
  assert.ok(rules.every(([, to, code]) => to === '/index.html' && code === '200!'), 'every app route must be forced (200!)')
  ok(`_redirects serves the app only at ${PUBLIC_PATHS.join(', ')} (and their trailing /)`)
}

console.log(`\n${passed} passed`)

// the manual ships unfinished: it must say so on top
{
  const manual = readFileSync(new URL(`../public${MANUAL_FILE}`, import.meta.url), 'utf8')
  assert.match(manual, /id="wip-banner"[^>]*>[^<]*en construcción/, `${MANUAL_FILE} must carry the under-construction banner`)
  // .shell is a two-column grid: a sibling of <main> becomes a grid cell
  assert.match(manual, /<main>\s*<div class="wip-banner"/, 'the banner must be the first child of <main>')
  console.log('manual banner ok')
}

// Workbox precache (cleanURLs) and Netlify both answer /x with public/x.html or public/x/index.html
{
  const pub = new URL('../public/', import.meta.url)
  const shadows = readdirSync(pub, { recursive: true })
    .filter((f) => String(f).endsWith('.html'))
    .map((f) => '/' + String(f).replace(/(\/index)?\.html$/, ''))
    .filter((route) => PUBLIC_PATHS.includes(route))
  assert.deepEqual(shadows, [], `public/ files shadow app routes: ${shadows}`)
  assert.ok(existsSync(new URL(`.${MANUAL_FILE}`, pub)), `MANUAL_FILE ${MANUAL_FILE} must exist in public/`)
  console.log('no public file shadows an app route')
}
