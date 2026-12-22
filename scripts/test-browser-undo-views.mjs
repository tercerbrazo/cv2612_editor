// Ctrl+Z / Ctrl+Shift+Z / Ctrl+Y on the System and Tutorial views leave the patch alone:
// the editor is hidden there, so an undo would change sounds and send CCs nobody sees.
import assert from 'node:assert/strict'
import { COMMANDS_CHANNEL } from '../src/enums.ts'
import { TITLE } from '../src/section-actions.ts'
import { STORAGE_KEY } from '../src/utils/storage.ts'
import { sleep, startBrowser, until } from './browser-harness.mjs'

const b = await startBrowser({
  port: Number(process.env.BROWSER_TEST_PORT) || 4614,
})
const { js, cdp } = b

await cdp('Page.addScriptToEvaluateOnNewDocument', {
  source: `(() => {
    window.__sent = []
    window.confirm = () => false
    const out = { id: 'vout', name: 'Views Out', state: 'connected', connection: 'open', type: 'output', send(d) { window.__sent.push(Array.from(d)) }, open: async () => out, close: async () => out, addEventListener() {}, removeEventListener() {} }
    const ma = { inputs: new Map(), outputs: new Map([['vout', out]]), sysexEnabled: true, onstatechange: null, addEventListener() {}, removeEventListener() {} }
    navigator.requestMIDIAccess = async () => ma
  })()`,
})
const OWNED = `!!document.querySelector('button[title="${TITLE.browse}"]') && !document.querySelector('.tab-notice')`
await cdp('Page.navigate', { url: `${b.origin}/` })
await until('the editor', () => js(OWNED))
await js(
  `localStorage.setItem(${JSON.stringify(STORAGE_KEY.midiOutId)}, 'vout')`,
)
await cdp('Page.reload')
await sleep(300)
await until('the editor with the fake MIDI Out', () => js(OWNED))

const doc = () =>
  js(
    `(() => { const s = JSON.parse(localStorage.getItem(${JSON.stringify(STORAGE_KEY.lastState)})); return s && JSON.stringify([s.patches[s.pid], s.library]) })()`,
  )
const paramCcs = () =>
  js(
    `window.__sent.filter((d) => (d[0] & 0xf0) === 0xb0 && (d[0] & 15) !== ${COMMANDS_CHANNEL}).length`,
  )
const key = async (k, modifiers) => {
  for (const type of ['keyDown', 'keyUp'])
    await cdp('Input.dispatchKeyEvent', {
      type,
      key: modifiers & 8 ? k.toUpperCase() : k,
      code: `Key${k.toUpperCase()}`,
      windowsVirtualKeyCode: k.toUpperCase().charCodeAt(0),
      modifiers,
    })
}
// the queue paces CCs out: an edit's tail must not be counted against the next key
const QUIET_MS = 600
const quiet = async () => {
  let n = await js('window.__sent.length')
  for (;;) {
    await sleep(QUIET_MS)
    const m = await js('window.__sent.length')
    if (m === n) return
    n = m
  }
}
const UNDO_KEYS = [
  ['Ctrl+Z', 'z', 2],
  ['Ctrl+Shift+Z', 'z', 2 | 8],
  ['Ctrl+Y', 'y', 2],
]
const toView = async (name) => {
  await js(
    `[...document.querySelectorAll('nav.view-tabs a')].find((a) => a.textContent.trim() === ${JSON.stringify(name)}).click()`,
  )
  await until(`the ${name} view`, () =>
    js(
      `[...document.querySelectorAll('nav.view-tabs a.active')].some((a) => a.textContent.trim() === ${JSON.stringify(name)}) || null`,
    ),
  )
  await js('document.activeElement?.blur()')
  await quiet()
}

// two picks in A1: one step to undo and, after it, one to redo
const pick = (name) =>
  js(
    `(() => { const sel = document.querySelector('section.instrument nav.section-bar > select'); sel.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true })); const o = [...sel.options].find((o) => o.textContent === ${JSON.stringify(name)}); Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, 'value').set.call(sel, o.value); sel.dispatchEvent(new Event('change', { bubbles: true })) })()`,
  )
await pick('Harp')
const d1 = await until('Harp picked and saved', async () => {
  const d = await doc()
  return d?.includes('"Harp"') ? d : null
})
await pick('Trumpet')
const d2 = await until('Trumpet picked', async () =>
  (await doc()) !== d1 ? doc() : null,
)
await key('z', 2)
await until('the editor undoes on its own view', async () =>
  (await doc()) === d1 ? true : null,
)

const failures = []
for (const view of ['System', 'Tutorial']) {
  await toView(view)
  for (const [label, k, mods] of UNDO_KEYS) {
    const before = await doc()
    const sent = await paramCcs()
    await key(k, mods)
    await sleep(400)
    const after = await doc()
    const more = (await paramCcs()) - sent
    if (after !== before || more)
      failures.push(
        `${label} on ${view} changed the hidden patch (${more} CCs sent to the module)`,
      )
    // put the step back so every key starts from the same history
    if (after !== before) {
      await toView('Editor')
      await key(after === d2 ? 'z' : 'y', 2)
      await until('history restored', async () =>
        (await doc()) === d1 ? true : null,
      )
      await toView(view)
    }
  }
}
// the module's settings, bindings and X/Y/Z modes are not undoable: focus on them is not the patch's
await toView('Editor')
const SETTINGS_CONTROLS = [
  [
    'a settings slider',
    'section.panel.module input[type=range]:not(:disabled)',
  ],
  ['a settings menu', 'section.panel.module select'],
  ['a MIDI panel control', 'section.panel.midi-panel select'],
]
for (const [what, css] of SETTINGS_CONTROLS) {
  assert.ok(
    await js(`!!document.querySelector(${JSON.stringify(css)})`),
    `fixture: ${what} (${css}) is on the page`,
  )
  for (const [label, k, mods] of UNDO_KEYS) {
    await js(`document.querySelector(${JSON.stringify(css)}).focus()`)
    const before = await doc()
    const sent = await paramCcs()
    await key(k, mods)
    await sleep(400)
    const more = (await paramCcs()) - sent
    if ((await doc()) !== before || more)
      failures.push(
        `${label} with focus on ${what} changed the patch (${more} CCs sent to the module)`,
      )
  }
}
assert.deepEqual(failures, [], failures.join('; '))
assert.deepEqual(b.exceptions, [], `page errors: ${b.exceptions.join(' | ')}`)
console.log(
  'ok - Ctrl+Z, Ctrl+Shift+Z and Ctrl+Y on System, Tutorial and the settings controls leave the patch and the module alone',
)
await b.close()
process.exit(0)
