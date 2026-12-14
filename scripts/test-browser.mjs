// The production build in a real Chrome: tooltips, the instrument ▶, its blink, and saved-state rescue.
// Needs Chrome or Chromium (CHROME=/path overrides the lookup); without one it fails, never skips.
import assert from 'node:assert/strict'
import { execFileSync, spawn } from 'node:child_process'
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { CURRENT_VERSION as CURRENT } from '../src/utils/persist.ts'

const PORT = 4612
const ORIGIN = `http://127.0.0.1:${PORT}`
const fixtureV15 = readFileSync(new URL('./fixtures/state-v15.json', import.meta.url), 'utf8')

function findChrome() {
  if (process.env.CHROME) return process.env.CHROME
  for (const name of ['google-chrome', 'google-chrome-stable', 'chromium', 'chromium-browser']) {
    try {
      return execFileSync('which', [name], { encoding: 'utf8' }).trim()
    } catch {}
  }
  throw new Error('test-browser: no Chrome/Chromium on PATH; set CHROME=/path/to/chrome')
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms))
async function until(what, fn, ms = 10000) {
  const end = Date.now() + ms
  for (;;) {
    const v = await fn().catch(() => undefined)
    if (v) return v
    if (Date.now() > end) throw new Error(`timed out waiting for ${what}`)
    await sleep(100)
  }
}

const work = mkdtempSync(join(tmpdir(), 'cv2612-browser-'))
const outDir = join(work, 'dist')
const procs = []
// each child leads its own process group, so its own children (Chrome's renderers) die with it
const start = (cmd, args) => procs.push(spawn(cmd, args, { stdio: 'ignore', detached: true }))
const cleanup = () => {
  for (const p of procs) try { process.kill(-p.pid, 'SIGKILL') } catch {}
  rmSync(work, { recursive: true, force: true })
}
process.on('exit', cleanup)
for (const sig of ['SIGINT', 'SIGTERM']) process.on(sig, () => process.exit(1))

const VITE = new URL('../node_modules/vite/bin/vite.js', import.meta.url).pathname
execFileSync(process.execPath, [VITE, 'build', '--outDir', outDir, '--logLevel', 'error'], { stdio: 'inherit' })
start(process.execPath, [VITE, 'preview', '--outDir', outDir, '--port', String(PORT), '--strictPort', '--host', '127.0.0.1'])
await until('vite preview', () => fetch(ORIGIN).then((r) => r.ok))

const profile = join(work, 'profile')
start(findChrome(), [
  '--headless=new', '--remote-debugging-port=0', `--user-data-dir=${profile}`, '--no-first-run',
  '--autoplay-policy=no-user-gesture-required', '--window-size=1500,900', 'about:blank',
])
const portFile = join(profile, 'DevToolsActivePort')
await until('Chrome DevTools port', async () => existsSync(portFile) && readFileSync(portFile, 'utf8').includes('\n'))
const devPort = readFileSync(portFile, 'utf8').split('\n')[0]
const target = await until('a page target', () =>
  fetch(`http://127.0.0.1:${devPort}/json/list`).then((r) => r.json()).then((l) => l.find((t) => t.type === 'page')))

const ws = new WebSocket(target.webSocketDebuggerUrl)
await new Promise((r, j) => { ws.onopen = r; ws.onerror = j })
let nextId = 1
const pending = new Map()
const errors = []
ws.onmessage = (m) => {
  const msg = JSON.parse(m.data)
  if (msg.id && pending.has(msg.id)) {
    const { resolve, reject } = pending.get(msg.id)
    pending.delete(msg.id)
    msg.error ? reject(new Error(msg.error.message)) : resolve(msg.result)
  } else if (msg.method === 'Page.javascriptDialogOpening') {
    // a prompt/confirm/alert freezes the page; fail with its text instead of hanging
    console.error(`test-browser: the page opened a ${msg.params.type} dialog: ${msg.params.message}`)
    process.exit(1)
  } else if (msg.method === 'Runtime.exceptionThrown') errors.push(msg.params.exceptionDetails.exception?.description ?? msg.params.exceptionDetails.text)
}
const CDP_TIMEOUT_MS = 15000
const cdp = (method, params = {}) => new Promise((resolve, reject) => {
  const id = nextId++
  const timer = setTimeout(() => {
    pending.delete(id)
    reject(new Error(`test-browser: ${method} got no answer in ${CDP_TIMEOUT_MS} ms`))
  }, CDP_TIMEOUT_MS)
  pending.set(id, { resolve: (v) => { clearTimeout(timer); resolve(v) }, reject: (e) => { clearTimeout(timer); reject(e) } })
  ws.send(JSON.stringify({ id, method, params }))
})
const js = async (expression) => {
  const r = await cdp('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true })
  if (r.exceptionDetails) throw new Error(`page threw: ${r.exceptionDetails.exception?.description ?? r.exceptionDetails.text}`)
  return r.result.value
}
// the scroll event lands a frame later and closes any tooltip, so let it pass before pointing
const center = (selector) => js(`(async () => { const e = ${selector}; if (!e) return null; e.scrollIntoView({ block: 'center' }); for (let i = 0; i < 3; i++) await new Promise(requestAnimationFrame); const r = e.getBoundingClientRect(); return [r.x + r.width / 2, r.y + r.height / 2] })()`)
const mouse = async (type, [x, y]) => cdp('Input.dispatchMouseEvent', { type, x, y, button: 'left', clickCount: type === 'mouseMoved' ? 0 : 1 })
const hover = async (selector) => mouse('mouseMoved', await center(selector))
const click = async (selector) => {
  const at = await center(selector)
  assert.ok(at, `nothing to click: ${selector}`)
  await mouse('mouseMoved', at)
  await mouse('mousePressed', at)
  await mouse('mouseReleased', at)
}
const open = async (localState) => {
  await cdp('Page.navigate', { url: ORIGIN + '/' })
  await until('the editor', () => js(`!!document.querySelector('button[title="Browse Instruments"]')`))
  if (localState === undefined) return
  await js(`(() => { localStorage.clear(); ${localState === null ? '' : `localStorage.setItem('lastState', ${JSON.stringify(localState)})`} })()`)
  await cdp('Page.reload')
  await sleep(300)
  await until('the editor after reload', () => js(`!!document.querySelector('button[title="Browse Instruments"]')`))
}
await cdp('Page.enable')
await cdp('Runtime.enable')
let groups = 0
const ok = (label) => { groups++; console.log(`browser: ${label}`) }

// every control stays readable under the pointer: text vs the background actually behind it
const MIN_CONTRAST = 3 // WCAG 2.1 non-text and large-text minimum
const contrastSweep = async (scope) => {
  const n = await js(`(window.__ctl = [...document.querySelectorAll(${JSON.stringify(scope)})].filter((e) => { const r = e.getBoundingClientRect(); return r.width > 0 && r.height > 0 && getComputedStyle(e).visibility === 'visible' && e.textContent.trim() })).length`)
  const bad = []
  for (let i = 0; i < n; i++) {
    const at = await center(`window.__ctl[${i}]`)
    await mouse('mouseMoved', at)
    const m = await js(`(() => {
      const e = window.__ctl[${i}]
      const rgba = (c) => (c.match(/[\\d.]+/g) || []).map(Number)
      const lum = ([r, g, b]) => { const f = (v) => { v /= 255; return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4 }; return 0.2126 * f(r) + 0.7152 * f(g) + 0.0722 * f(b) }
      let bg = null
      for (let x = e; x; x = x.parentElement) { const c = rgba(getComputedStyle(x).backgroundColor); if (c.length === 3 || (c.length === 4 && c[3] > 0.5)) { bg = c; break } }
      bg = bg ?? rgba(getComputedStyle(document.body).backgroundColor)
      const fg = rgba(getComputedStyle(e).color)
      const [a, b] = [lum(fg), lum(bg)].sort((p, q) => q - p)
      return { label: (e.title || e.textContent.trim()).slice(0, 30), ratio: +((a + 0.05) / (b + 0.05)).toFixed(2), fg: fg.join(','), bg: bg.join(','), disabled: e.disabled === true }
    })()`)
    if (!m.disabled && m.ratio < MIN_CONTRAST) bad.push(`${m.label} ${m.ratio}:1 (${m.fg} on ${m.bg})`)
  }
  return { n, bad }
}
await open(null)
const sweepEditor = await contrastSweep('a, button, select')
await click(`document.querySelector('button[title="Browse Instruments"]')`)
const sweepBrowser = await contrastSweep('#browser a, #browser button, #browser select')
await click(`document.querySelector('#browser button[title="Close"]')`)
await click(`[...document.querySelectorAll('nav.view-tabs a')].find((a) => a.textContent === 'System')`)
await until('the System page', () => js(`document.querySelectorAll('.system-page button, .system-page a, .system-page select').length > 0`))
const sweepSystem = await contrastSweep('main a, main button, main select, .system-page a, .system-page button, .system-page select')
await click(`[...document.querySelectorAll('nav.view-tabs a')].find((a) => a.textContent === 'Editor')`)
const bad = [...sweepEditor.bad, ...sweepBrowser.bad, ...sweepSystem.bad]
assert.deepEqual(bad, [], `hovered controls below ${MIN_CONTRAST}:1:\n  ${bad.join('\n  ')}`)
assert.ok(sweepEditor.n > 10 && sweepBrowser.n > 40 && sweepSystem.n > 0, `swept ${sweepEditor.n}/${sweepBrowser.n}/${sweepSystem.n}: a view went missing`)
ok(`${sweepEditor.n} editor, ${sweepBrowser.n} instrument-browser and ${sweepSystem.n} System controls readable under the pointer (>= ${MIN_CONTRAST}:1)`)

// saved state: a real version 15 save loads with the user's instrument
await open(fixtureV15)
await click(`document.querySelector('button[title="Browse Instruments"]')`)
const rows = await js(`[...document.querySelectorAll('#browser nav.instrument-entry a')].map((a) => a.textContent)`)
assert.ok(rows.includes('Fixture Bass'), 'the v15 user instrument is in the library')
assert.equal(rows.length, 44, '43 factory instruments + the user\'s')
ok('a version 15 save opens with its user instrument and the factory bank')

// every row's ▶ is visible, and the row does not shift when its other buttons appear
const ROW = (name) => `[...document.querySelectorAll('#browser nav.instrument-entry')].find((n) => n.querySelector('a').textContent === ${JSON.stringify(name)})`
const play = (name) => `${ROW(name)}.querySelector('button.preview')`
const hidden = await js(`[...document.querySelectorAll('#browser button.preview')].filter((b) => getComputedStyle(b).visibility !== 'visible' || b.getBoundingClientRect().width === 0).length`)
assert.equal(hidden, 0, `${hidden} ▶ buttons are not visible`)
const widthBefore = await js(`${ROW('SyncLead')}.querySelector('a').getBoundingClientRect().width`)
await hover(play('SyncLead'))
assert.equal(await js(`${ROW('SyncLead')}.querySelector('a').getBoundingClientRect().width`), widthBefore, 'the row keeps its width on hover')
const look = await js(`(() => { const s = getComputedStyle(${play('SyncLead')}); return [s.color, s.backgroundColor] })()`)
assert.notEqual(look[0], look[1], `the hovered ▶ is drawn in its own background colour: ${look}`)
ok(`all ${rows.length} ▶ visible; hovered ▶ ${look[0]} on ${look[1]}; row width steady`)

// the tooltip: opaque, untinted, not clipped by the scrolling list, no native duplicate
const tip = await until('the tooltip', () => js(`(() => { const t = document.querySelector('.tooltip-layer'); if (!t || getComputedStyle(t).visibility !== 'visible') return null; const s = getComputedStyle(t), r = t.getBoundingClientRect(); return { text: t.textContent, opacity: s.opacity, filter: s.filter, inView: r.left >= 0 && r.top >= 0 && r.right <= innerWidth && r.bottom <= innerHeight, native: ${play('SyncLead')}.getAttribute('title') } })()`))
assert.deepEqual(tip, { text: 'Preview (emulated YM2612)', opacity: '1', filter: 'none', inView: true, native: null })
await mouse('mouseMoved', [2, 2]) // the page margin: nothing with a tooltip
await until('the tooltip to close', () => js(`!document.querySelector('.tooltip-layer')`))
assert.equal(await js(`${play('SyncLead')}.getAttribute('title')`), 'Preview (emulated YM2612)', 'the title comes back')
const toolbarTip = await (async () => {
  await click(`document.querySelector('#browser .close, #browser button[title="Close"]') ?? [...document.querySelectorAll('#browser button')].find((b) => b.textContent.trim() === 'x')`)
  await hover(`document.querySelector('button[title="Save as New Instrument"]')`)
  assert.equal(await js(`document.querySelector('.tooltip-layer')?.textContent ?? null`) === 'Close', false, 'no tooltip left over from the closed modal')
  return until('the toolbar tooltip', () => js(`(() => { const t = document.querySelector('.tooltip-layer'); return t && getComputedStyle(t).visibility === 'visible' && [t.textContent, getComputedStyle(t).filter, getComputedStyle(t).color] })()`))
})()
assert.equal(toolbarTip[0], 'Save as New Instrument')
assert.equal(toolbarTip[1], 'none', 'the grayscale toolbar does not tint its tooltip')
ok(`tooltips: opaque, untinted (${toolbarTip[2]}), inside the viewport, native title muted and restored`)

// the ▶ blinks from the click until its sample ends, and moves to the next one played
await click(`document.querySelector('button[title="Browse Instruments"]')`)
const playing = `[...document.querySelectorAll('#browser button.preview.playing')].map((b) => b.closest('nav').querySelector('a').textContent)`
await click(play('SyncLead'))
assert.deepEqual(await js(playing), ['SyncLead'], 'blinks from the click')
assert.equal(await js(`getComputedStyle(${play('SyncLead')}).animationName`), 'playing-blink')
await sleep(500)
await click(play('Chimes B'))
assert.deepEqual(await until('Chimes B to take over', () => js(playing).then((p) => p[0] === 'Chimes B' && p)), ['Chimes B'])
const t0 = Date.now()
await until('the sample to end', () => js(playing).then((p) => p.length === 0), 8000)
const lasted = Date.now() - t0
assert.ok(lasted > 2500, `stopped blinking after ${lasted} ms, before the 3.5 s sample ended`)
ok(`▶ blinks from the click, hands over to the next preview, stops ${lasted} ms later with the sample`)

// an unreadable save: fresh editor, the save kept byte for byte until dismissed
const v14 = JSON.stringify({ ...JSON.parse(fixtureV15), version: 14 })
await open(v14)
assert.ok(await js(`!!document.querySelector('.rescue-notice')`), 'the rescue notice shows')
const keptV14 = () => js(`localStorage.getItem('lastState.unreadable') === ${JSON.stringify(v14)}`)
assert.equal(await keptV14(), true, 'kept byte for byte')
// any edit saves the fresh state over lastState: open and close the browser
await click(`document.querySelector('button[title="Browse Instruments"]')`)
await click(`document.querySelector('#browser button[title="Close"]')`)
assert.equal(await js(`JSON.parse(localStorage.getItem('lastState')).version`), CURRENT, 'the fresh state was saved')
await cdp('Page.reload')
await until('the notice after a reload', () => js(`!!document.querySelector('.rescue-notice')`))
assert.equal(await keptV14(), true, 'still kept after the fresh state was saved')
await click(`[...document.querySelectorAll('.rescue-notice button')].find((b) => b.textContent === 'Dismiss')`)
assert.equal(await js(`localStorage.getItem('lastState.unreadable')`), null, 'dismiss clears it')
assert.ok(await js(`!document.querySelector('.rescue-notice')`))
ok('an unreadable save is kept across reloads and cleared only by Dismiss')

assert.deepEqual(errors, [], `uncaught page errors: ${errors.join(' | ')}`)
console.log(`browser: ${groups} groups passed, no page errors`)
ws.close()
process.exit(0)
