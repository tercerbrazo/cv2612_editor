/*
 * Live-edit stream generator: drives the built editor in headless Chrome with a
 * fake MIDI output, SYNCs, makes a scripted session of real UI edits, VERIFYs,
 * then SYNCs the final state again. The two byte streams become fixtures for
 * the firmware's test_editor_live.cpp: both must leave the module identical.
 *
 * Run: node --experimental-transform-types scripts/gen-live-stream.mjs <chrome> <url of a vite preview> <outdir>
 */
import { spawn } from 'node:child_process'
import { existsSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { drainWire, FW_MAIN_TARGET, selectOption } from './browser-harness.mjs'

const [chrome, url, outdir] = process.argv.slice(2)
if (!chrome || !url || !outdir) {
  console.error(
    'usage: node --experimental-transform-types scripts/gen-live-stream.mjs <chrome> <editor url> <outdir>',
  )
  process.exit(1)
}
const prof = mkdtempSync(join(process.env.TMPDIR ?? '/tmp', 'cap-'))
const p = spawn(
  chrome,
  [
    '--headless=new',
    '--mute-audio',
    '--remote-debugging-port=0',
    `--user-data-dir=${prof}`,
    '--no-first-run',
    '--window-size=1300,2600',
    'about:blank',
  ],
  { stdio: 'ignore', detached: true },
)
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))
const pf = join(prof, 'DevToolsActivePort')
for (
  let i = 0;
  i < 100 && !(existsSync(pf) && readFileSync(pf, 'utf8').includes('\n'));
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
// the module under test runs this tree's firmware: nothing newer than the stable release is held back
await cdp('Page.addScriptToEvaluateOnNewDocument', { source: FW_MAIN_TARGET })
await cdp('Page.addScriptToEvaluateOnNewDocument', {
  source: `(() => {
  window.__out = []; window.confirm = () => true
  const out = { id: 'mod', name: 'CV2612 (fake)', state: 'connected', connection: 'open', type: 'output', send(b) { window.__out.push(...b) }, addEventListener() {}, removeEventListener() {} }
  const ma = { inputs: new Map(), outputs: new Map([['mod', out]]), onstatechange: null, addEventListener() {}, removeEventListener() {} }
  navigator.requestMIDIAccess = async () => ma
})()`,
})
await cdp('Page.navigate', { url })
for (
  let i = 0;
  i < 100 && !(await js(`document.querySelectorAll('.operator').length > 0`));
  i++
)
  await sleep(200)
// null unless the element is laid out and on top at its centre: a hidden one would get a click at 0,0
const center = (sel) =>
  js(
    `(() => { const e = ${sel}; if (!e) return null; e.scrollIntoView({ block: 'center' }); const r = e.getBoundingClientRect(); if (!r.width || !r.height) return null; const x = r.x + r.width / 2, y = r.y + r.height / 2; const top = document.elementFromPoint(x, y); return top && (e.contains(top) || top.contains(e)) ? [x, y] : null })()`,
  )
const mouse = (type, [x, y], modifiers = 0, button = 'left') =>
  cdp('Input.dispatchMouseEvent', {
    type,
    x,
    y,
    modifiers,
    button,
    clickCount: 1,
  })
const click = async (sel, modifiers = 0) => {
  const at = await center(sel)
  if (!at) throw new Error(`nothing to click: ${sel}`)
  await mouse('mouseMoved', at, modifiers)
  await mouse('mousePressed', at, modifiers)
  await mouse('mouseReleased', at, modifiers)
  await sleep(150)
}
// one event per edit, as a user makes it: a second 'change' reads the value React restored and undoes it
const setValue = async (sel, v, proto = 'HTMLInputElement', ev = 'input') => {
  await js(
    `(() => { const e = ${sel}; if (!e) throw new Error('missing'); Object.getOwnPropertyDescriptor(${proto}.prototype, 'value').set.call(e, ${JSON.stringify(String(v))}); e.dispatchEvent(new Event('${ev}', { bubbles: true })) })()`,
  )
  await sleep(60)
  const [now, want] = await js(
    `(() => { const e = ${sel}; const v = ${JSON.stringify(String(v))}; return [e.value, e.type === 'range' ? String(Math.min(+e.max, Math.max(+e.min, +v))) : v] })()`,
  )
  if (now !== want)
    throw new Error(`edit did not stick: ${sel} = ${v}, reads ${now}`)
}
// waits for the option: the MIDI list fills after the page answers requestMIDIAccess
const select = (sel, v) => selectOption(js, sel, v)
const drain = (what) =>
  drainWire(js, 'window.__out.length', { what, sends: false, quietMs: 1500 })
const marks = {}
const mark = async (name) => {
  marks[name] = await drain(name)
}
const q = (s) => `document.querySelector(${JSON.stringify(s)})`
const qa = (s, i) => `document.querySelectorAll(${JSON.stringify(s)})[${i}]`
const cell = (sid, cid) =>
  `document.querySelectorAll('.instruments-matrix tbody tr')[${sid}].querySelectorAll('td.cell')[${cid}]`
const opRange = (op, i) =>
  `document.querySelectorAll('.channel .operator')[${op}].querySelectorAll('input[type=range]')[${i}]`
const chRange = (i) =>
  `document.querySelectorAll('.channel > .four-cols > .col')[0].querySelectorAll('input[type=range]')[${i}]`
const picker = q('section.instrument nav.section-bar > select')
const sync = q('a[title="Sync MIDI"]')

const steps = async () => {
  await select(q('nav.midi select'), 'mod')
  await sleep(500)
  await click(sync)
  await mark('synced')

  // one cell: library instrument, channel params, an operator, algorithm
  await select(
    picker,
    await js(
      `[...${picker}.options].find((o) => o.textContent.trim() === 'DX Piano 01').value`,
    ),
  )
  await setValue(chRange(0), 5) // lfo
  await setValue(chRange(3), 3) // fb
  await setValue(opRange(1, 2), 40) // OP2 tl
  await click(qa('.algo-strip button', 4))

  // multi-cell: A1..B3, then one operator param for all six
  await click(cell(1, 2), 8)
  await setValue(opRange(0, 0), 7) // OP1 mul
  // another cell gets a different instrument
  await click(cell(3, 5))
  await select(
    picker,
    await js(
      `[...${picker}.options].find((o) => o.textContent.trim() === 'Solid Bass')?.value ?? ${picker}.options[3].value`,
    ),
  )

  // ctrl+click takes B3 out; then a mixed slider unified by a real thumb press
  await click(cell(1, 2), 2)
  const thumb = await js(
    `(() => { const i = ${opRange(0, 3)}; i.scrollIntoView({ block: 'center' }); const r = i.getBoundingClientRect(); if (!r.width || !r.height) throw new Error('the slider is not laid out'); return [r.x + 8 + (r.width - 16) * (i.value / i.max), r.y + r.height / 2] })()`,
  )
  await mouse('mouseMoved', thumb)
  await mouse('mousePressed', thumb)
  await mouse('mouseReleased', thumb)
  await sleep(200)
  // × resets OP3 in every selected cell
  await click(
    `document.querySelectorAll('.channel .operator')[2].querySelector('[title="Reset operator 3 to Init"]')`,
  )

  // module: every global, every axis mode
  const ms = (i) => qa('section.module select', i)
  for (const [i, k] of [
    [0, 2],
    [1, 3],
    [2, 4],
    [3, 1],
    [4, 2],
    [5, 0],
  ])
    await select(ms(i), await js(`${ms(i)}.options[${k}].value`))
  for (const [i, v] of [
    [0, 70],
    [1, 60],
    [2, 7],
    [3, 90],
    [4, 40],
  ])
    await setValue(qa('section.module input[type=range]', i), v)
  // morph: a preset, then keep and velocity from Advanced (CC41 three times)
  await select(q('.morph-options select'), 'scenes-jump')
  await select(q('.morph-row[data-option="keep"] select'), 1)
  await select(q('.morph-row[data-option="velocity"] select'), 1)
  // bindings: Z takes all then lets go; X takes OP4 tl; Y takes lfo and fb
  await click(q('button[title="Bind every parameter to Z"]'))
  await click(q('button[title="Unbind everything Z drives"]'))
  await click(q('a[title="Bind parameters to X"]'))
  await click(
    `document.querySelectorAll('.channel .operator')[3].querySelectorAll('.slider')[2]`,
  )
  await click(q('a[title="Bind parameters to X"]'))
  await click(q('a[title="Bind parameters to Y"]'))
  await click(
    `document.querySelectorAll('.channel > .four-cols > .col')[0].querySelectorAll('.slider')[0]`,
  )
  await click(
    `document.querySelectorAll('.channel > .four-cols > .col')[0].querySelectorAll('.slider')[3]`,
  )
  await click(q('a[title="Bind parameters to Y"]'))
  const counts = await js(
    `['X','Y','Z'].map((a) => document.querySelector('a[title="Bind parameters to ' + a + '"]').textContent.trim()).join(' / ')`,
  )
  if (counts !== 'bind · 1 / bind · 2 / bind · 0')
    throw new Error(`bindings not as scripted: ${counts}`)
  await mark('edited')
  // VERIFY with an edit still queued: a second SYNC fills the queue, then OP2 tl, VERIFY,
  // and OP2 tl again before the first value has left (the queue replaces it behind the CRC)
  await js(`${sync}.click()`)
  await setValue(opRange(1, 2), 30)
  await js(`${q('a[title="Verify State Checksum"]')}.click()`)
  await setValue(opRange(1, 2), 50)
  await mark('verified')

  await click(sync)
  await mark('resynced')
}

try {
  await steps()
} catch (e) {
  errors.push(String(e.stack ?? e))
}
const bytes = (await js('window.__out')) ?? []
if (!bytes.length)
  errors.push('nothing captured: the MIDI stub never ran in the page')
const hex = (xs) => xs.map((b) => b.toString(16).padStart(2, '0')).join('')
const head = (what, n) =>
  `# ${what} (${n} bytes)\n# regenerate: node scripts/gen-live-stream.mjs (cv2612_editor repo)\n`
if (!errors.length) {
  const live = bytes.slice(0, marks.verified)
  const full = bytes.slice(marks.verified, marks.resynced)
  writeFileSync(
    join(outdir, 'editor_live_mixed.hex'),
    `${head('SYNC, UI edits sent live, VERIFY', live.length) + hex(live)}\n`,
  )
  writeFileSync(
    join(outdir, 'editor_live_mixed_final.hex'),
    `${head('full SYNC of the same final state', full.length) + hex(full)}\n`,
  )
}
console.log(
  JSON.stringify({ marks, live: marks.edited - marks.synced, errors }),
)
process.kill(-p.pid, 'SIGKILL')
process.exit(errors.length ? 2 : 0)
