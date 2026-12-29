/*
 * Live stream generator: drives the built editor in headless Chrome with a fake MIDI
 * output and a patch whose 24 cells all differ, through a session of selections with Live
 * on. Every MIDI byte and, per step, the scene the editor marks sounding become the fixture
 * for the firmware's test_editor_follow.cpp: the chip must hold that scene at each step.
 *
 * Run: node --experimental-transform-types scripts/gen-follow-stream.mjs <chrome> <url of a vite preview> <outdir>
 */
import { spawn } from 'node:child_process'
import { existsSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { STORAGE_KEY } from '../src/utils/storage.ts'
import {
  drainWire,
  FW_MAIN_TARGET,
  selectOption,
  until,
} from './browser-harness.mjs'

const [chrome, url, outdir] = process.argv.slice(2)
if (!chrome || !url || !outdir) {
  console.error(
    'usage: node --experimental-transform-types scripts/gen-follow-stream.mjs <chrome> <editor url> <outdir>',
  )
  process.exit(1)
}
const FIXTURE = 'editor_follow.stream'
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))
const prof = mkdtempSync(join(process.env.TMPDIR ?? '/tmp', 'follow-'))
const p = spawn(
  chrome,
  [
    '--headless=new',
    '--mute-audio',
    '--remote-debugging-port=0',
    `--user-data-dir=${prof}`,
    '--no-first-run',
    '--window-size=1500,1000',
    'about:blank',
  ],
  { stdio: 'ignore', detached: true },
)
const pf = join(prof, 'DevToolsActivePort')
for (
  let i = 0;
  i < 150 && !(existsSync(pf) && readFileSync(pf, 'utf8').includes('\n'));
  i++
)
  await sleep(100)
const port = readFileSync(pf, 'utf8').split('\n')[0]
const t = (
  await (await fetch(`http://127.0.0.1:${port}/json/list`)).json()
).find((x) => x.type === 'page')
const ws = new WebSocket(t.webSocketDebuggerUrl)
await new Promise((r) => (ws.onopen = r))
let id = 0
const pend = new Map()
const errors = []
ws.onmessage = (m) => {
  const d = JSON.parse(m.data)
  if (d.method === 'Runtime.exceptionThrown')
    errors.push(
      d.params.exceptionDetails.exception?.description ??
        d.params.exceptionDetails.text,
    )
  // the leave-page prompt of a reload with MIDI still queued: left as a user would
  if (
    d.method === 'Page.javascriptDialogOpening' &&
    d.params.type === 'beforeunload'
  )
    cdp('Page.handleJavaScriptDialog', { accept: true })
  else if (d.method === 'Page.javascriptDialogOpening')
    errors.push(`a ${d.params.type} dialog: ${d.params.message}`)
  pend.get(d.id)?.(d.result ?? d.error)
  pend.delete(d.id)
}
const cdp = (method, params = {}) =>
  new Promise((r) => {
    pend.set(++id, r)
    ws.send(JSON.stringify({ id, method, params }))
  })
const js = async (e) => {
  const r = await cdp('Runtime.evaluate', {
    expression: e,
    awaitPromise: true,
    returnByValue: true,
  })
  if (r?.exceptionDetails)
    throw new Error(
      `js failed: ${e.slice(0, 120)}: ${r.exceptionDetails.exception?.description}`,
    )
  return r?.result?.value
}
await cdp('Runtime.enable')
await cdp('Page.enable')
// the bytes outlive a reload in sessionStorage; unplug/plug fire the access's statechange
// the module under test runs this tree's firmware: nothing newer than the stable release is held back
await cdp('Page.addScriptToEvaluateOnNewDocument', { source: FW_MAIN_TARGET })
await cdp('Page.addScriptToEvaluateOnNewDocument', {
  source: `(() => {
  window.confirm = () => true
  window.prompt = (m, d) => d || 'Follow'
  const keep = () => sessionStorage.setItem('wire', JSON.stringify(window.__out))
  window.__out = JSON.parse(sessionStorage.getItem('wire') || '[]')
  const out = { id: 'mod', name: 'CV2612 (fake)', state: 'connected', connection: 'open', type: 'output', send(b) { window.__out.push(...b); keep() }, addEventListener() {}, removeEventListener() {} }
  const ma = { inputs: new Map(), outputs: new Map([['mod', out]]), onstatechange: null, addEventListener() {}, removeEventListener() {} }
  window.__plug = (on) => { out.state = on ? 'connected' : 'disconnected'; on ? ma.outputs.set('mod', out) : ma.outputs.delete('mod'); ma.onstatechange?.({ port: out }) }
  navigator.requestMIDIAccess = async () => ma
})()`,
})

// every cell of both patches a different library instrument, each scene its own LFO
const state = JSON.parse(
  readFileSync(new URL('./fixtures/state-v15.json', import.meta.url), 'utf8'),
)
const libIds = Object.keys(state.library)
Object.values(state.patches).forEach((patch, pi) => {
  patch.scenes.forEach((scene, sid) => {
    scene.lfo = (sid * 2 + pi) % 8
    scene.channels = scene.channels.map((_, cid) => {
      const lid = libIds[(1 + pi * 24 + sid * 6 + cid) % libIds.length]
      return { ...structuredClone(state.library[lid].instrument), origin: lid }
    })
  })
})
const FOLLOW = `document.querySelector('nav.section-bar button[aria-label="live"]')`
const ready = async () => {
  for (let i = 0; i < 100; i++) {
    if (await js(`!!${FOLLOW}`)) return
    await sleep(200)
  }
  throw new Error('the editor never showed Live')
}
await cdp('Page.navigate', { url })
await ready()
await js(
  `localStorage.clear(); sessionStorage.clear(); localStorage.setItem(${JSON.stringify(STORAGE_KEY.lastState)}, ${JSON.stringify(JSON.stringify(state))})`,
)
await cdp('Page.reload')
await ready()

const cell = (sid, cid) =>
  `document.querySelectorAll('.instruments-matrix tbody tr')[${sid}].querySelectorAll('td.cell')[${cid}]`
// the grid scrolls once into view; per-cell scrolling would move the points of a drag
const at = (sid, cid) =>
  js(
    `(() => { const c = ${cell(sid, cid)}; let r = c.getBoundingClientRect(); if (r.top < 0 || r.bottom > innerHeight) { document.querySelector('.instruments-matrix').scrollIntoView({ block: 'center' }); r = c.getBoundingClientRect() } return [r.x + 20, r.y + r.height / 2] })()`,
  )
const mouse = (type, [x, y], modifiers = 0) =>
  cdp('Input.dispatchMouseEvent', {
    type,
    x,
    y,
    modifiers,
    button: 'left',
    clickCount: type === 'mouseMoved' ? 0 : 1,
  })
// modifiers: 2 = ctrl, 8 = shift
const pick = async (sid, cid, modifiers = 0) => {
  const xy = await at(sid, cid)
  for (const type of ['mouseMoved', 'mousePressed', 'mouseReleased'])
    await mouse(type, xy, modifiers)
}
const drag = async (from, to) => {
  const a = await at(...from)
  const b = await at(...to)
  await mouse('mouseMoved', a)
  await mouse('mousePressed', a)
  await mouse('mouseMoved', b)
  await mouse('mouseReleased', b)
}
const key = async (k, modifiers = 0) => {
  for (const type of ['keyDown', 'keyUp'])
    await cdp('Input.dispatchKeyEvent', {
      type,
      key: k,
      code: k.length === 1 ? `Key${k.toUpperCase()}` : k,
      windowsVirtualKeyCode:
        k === 'Escape' ? 27 : k.toUpperCase().charCodeAt(0),
      modifiers,
    })
}
const press = (sel) => js(`${sel}.click()`)
// waits for the option: the MIDI list fills after the page answers requestMIDIAccess
const select = (sel, v) => selectOption(js, sel, v)
const q = (s) => `document.querySelector(${JSON.stringify(s)})`
const SYNC = q('a[title="Sync MIDI"]')
const VERIFY = q('a[title="Verify State Checksum"]')
const RC = `[...document.querySelectorAll('.dropdown')].find((d) => d.querySelector('label')?.textContent === 'rc').querySelector('select')`
const patchSelect = q('nav.section-bar select')
const closeLibrary = `document.querySelector('#browser .x-button')?.click()`
const drain = (what = 'a step') =>
  drainWire(js, 'window.__out.length', { what, sends: false, quietMs: 300 })
const sounding = () =>
  js(
    `(() => { const on = [...document.querySelectorAll('.instruments-matrix td.scene button')].map((b) => b.classList.contains('sounding')); if (on.filter(Boolean).length > 1) throw new Error('two letters filled'); return on.indexOf(true) })()`,
  )

const lines = []
let fed = 0
const step = async (label, action) => {
  await action()
  await drain()
  await js(closeLibrary)
  const bytes = await js('window.__out')
  if (bytes.length > fed)
    lines.push(
      `B ${bytes
        .slice(fed)
        .map((b) => b.toString(16).padStart(2, '0'))
        .join('')}`,
    )
  fed = bytes.length
  const s = await sounding()
  if (
    s < 0 &&
    (await js(
      `${FOLLOW}.getAttribute('aria-pressed') === 'true' && !${FOLLOW}.disabled`,
    ))
  )
    throw new Error(`${label}: Live is on with a MIDI Out and no letter is lit`)
  lines.push(`C ${s < 0 ? '-' : 'ABCD'[s]} ${label}`)
}
// back once the saved MIDI Out reconnects: until then the page has no MIDI Out light to drain on
const reload = async () => {
  await cdp('Page.reload')
  await ready()
  await until('MIDI Out back after the reload', () =>
    js(`!!document.querySelector('.midi-panel i') || null`),
  )
}

const steps = async () => {
  await step('MIDI Out, turbo, SYNC with Live off', async () => {
    await select(q('nav.midi select.out'), 'mod')
    await select(q('nav.midi select.speed'), 'turbo')
    await sleep(200)
    await press(SYNC)
  })
  await step('Live on', () => press(FOLLOW))
  await step('VERIFY', () => press(VERIFY))
  for (const [sid, cid] of [
    [2, 0],
    [2, 5],
    [3, 1],
    [1, 5],
    [0, 2],
    [1, 0],
    [3, 4],
    [0, 0],
  ])
    await step(`click ${'ABCD'[sid]}${cid + 1}`, () => pick(sid, cid))
  await step('ctrl B2', () => pick(1, 1, 2))
  await step('ctrl D3', () => pick(3, 2, 2))
  await step('ctrl C4', () => pick(2, 3, 2))
  await step('ctrl A6', () => pick(0, 5, 2))
  await step('ctrl A6 again: out of the selection', () => pick(0, 5, 2))
  await step('ctrl A1: out of the selection', () => pick(0, 0, 2))
  await step('Escape', () => key('Escape'))
  await step('click B3', () => pick(1, 2))
  await step('shift D5', () => pick(3, 4, 8))
  await step('ctrl+shift A1', () => pick(0, 0, 10))
  await step('Escape', () => key('Escape'))
  await step('drag C1..A4', () => drag([2, 0], [0, 3]))
  await step('drag D6..D1', () => drag([3, 5], [3, 0]))
  await step('patch 2', async () =>
    select(patchSelect, await js(`${patchSelect}.options[1].value`)),
  )
  await step('click B4 in patch 2', () => pick(1, 3))
  await step('VERIFY in patch 2', () => press(VERIFY))
  await step('patch 1', async () =>
    select(patchSelect, await js(`${patchSelect}.options[0].value`)),
  )
  for (const rc of [4, 16, 0, 9, 16])
    await step(`receive channel ${rc === 16 ? 'OMNI' : rc + 1}`, () =>
      select(RC, rc),
    )
  await step('rc 5, then click C2', async () => {
    await select(RC, 4)
    await drain()
    await pick(2, 1)
  })
  await step('receive channel OMNI', () => select(RC, 16))
  await step('MIDI Out unplugged', () => js('window.__plug(false)'))
  await step('click A5 unplugged', () => pick(0, 4))
  await step('MIDI Out back', () => js('window.__plug(true)'))
  await step('Live toggled 9 times', async () => {
    for (let i = 0; i < 9; i++) await press(FOLLOW)
  })
  await step('Live on again', () => press(FOLLOW))
  await step('click D6', () => pick(3, 5))
  await step('SYNC with Live on', () => press(SYNC))
  await step('VERIFY', () => press(VERIFY))
  await step(
    'normal speed: SYNC, cells of A, C, B clicked during it',
    async () => {
      await select(q('nav.midi select.speed'), 'normal')
      await press(SYNC)
      await sleep(300)
      await pick(0, 4)
      await sleep(400)
      await pick(2, 2)
      await sleep(400)
      await pick(1, 3)
    },
  )
  await step('VERIFY, turbo', async () => {
    await press(VERIFY)
    await drain()
    await select(q('nav.midi select.speed'), 'turbo')
  })
  await step('click A3, Ctrl+C', async () => {
    await pick(0, 2)
    await key('c', 2)
  })
  await step('click C6, Ctrl+V', async () => {
    await pick(2, 5)
    await drain()
    await key('v', 2)
  })
  await step('SAVE STATE', () => press(q('a[title="Save state to EEPROM"]')))
  await step('reload', reload)
  await step('click D4 after the reload', () => pick(3, 3))
  await step('VERIFY', () => press(VERIFY))
  await step('Live off', () => press(FOLLOW))
  await step('click A1 with Live off', () => pick(0, 0))
}

try {
  await steps()
} catch (e) {
  errors.push(String(e.stack ?? e))
}
const nBytes = lines
  .filter((l) => l.startsWith('B '))
  .reduce((n, l) => n + (l.length - 2) / 2, 0)
const nChecks = lines.filter((l) => l.startsWith('C ')).length
if (!nBytes)
  errors.push('nothing captured: the MIDI stub never ran in the page')
if (!errors.length)
  writeFileSync(
    join(outdir, FIXTURE),
    `# Live on through a session of selections\n# ${nBytes} bytes, ${nChecks} checkpoints\n# regenerate: node --experimental-transform-types scripts/gen-follow-stream.mjs (cv2612_editor repo)\n${lines.join('\n')}\n`,
  )
ws.close()
try {
  process.kill(-p.pid, 'SIGKILL')
} catch {}
if (errors.length) {
  console.error(`gen-follow-stream: ${errors.join('\n')}`)
  process.exit(1)
}
console.log(`${FIXTURE}: ${nBytes} bytes, ${nChecks} checkpoints`)
