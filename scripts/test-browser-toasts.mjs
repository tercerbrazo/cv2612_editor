// A toast floats over the page and the libraries, moves nothing, leaves on its own, waits under the
// pointer and closes with ×; a warning the user has to answer is a banner that stays.
import assert from 'node:assert/strict'
import { toastMs } from '../src/notice-timing.ts'
import { TITLE } from '../src/section-actions.ts'
import { STORAGE_KEY } from '../src/utils/storage.ts'
import {
  LOAD_INSTRUMENT,
  sleep,
  startBrowser,
  until,
} from './browser-harness.mjs'

const b = await startBrowser({
  port: Number(process.env.BROWSER_TEST_PORT) || 4618,
})
const { js, cdp } = b
await cdp('Page.addScriptToEvaluateOnNewDocument', {
  source: 'window.confirm = () => false',
})
await cdp('Page.navigate', { url: `${b.origin}/` })
await until(
  'the editor',
  () =>
    js(
      `!!document.querySelector('button[title="${TITLE.browse}"]') && !document.querySelector('.tab-notice')`,
    ),
  30000,
)

const doc = () =>
  js(
    `(() => { const s = JSON.parse(localStorage.getItem(${JSON.stringify(STORAGE_KEY.lastState)})); return s && JSON.stringify(s.patches[s.pid]) })()`,
  )
const notice = () =>
  js(
    `[...document.querySelectorAll('.say-notice')].map((n) => n.textContent).find((t) => /^(Undid|Redid)/.test(t)) ?? null`,
  )
const key = async (k) => {
  for (const type of ['keyDown', 'keyUp'])
    await cdp('Input.dispatchKeyEvent', {
      type,
      key: k,
      code: `Key${k.toUpperCase()}`,
      windowsVirtualKeyCode: k.toUpperCase().charCodeAt(0),
      modifiers: 2,
    })
}
const pick = async (name) => {
  const before = await doc()
  await js(LOAD_INSTRUMENT(name))
  await until(`${name} picked`, async () => (await doc()) !== before || null)
}

// where it is, whether it is the top thing there, and where what it floats over sits
const look = (under) =>
  js(
    `(() => { const t = document.querySelector('.toast'); if (!t) return null; const r = t.getBoundingClientRect(); const at = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2); return { top: t.contains(at), whole: r.left >= 0 && r.right <= innerWidth && r.top >= 0 && r.bottom <= innerHeight, x: r.left + r.width / 2, y: r.top + r.height / 2, under: document.querySelector(${JSON.stringify(under)}).getBoundingClientRect().top } })()`,
  )
const topOf = (sel) =>
  js(
    `document.querySelector(${JSON.stringify(sel)}).getBoundingClientRect().top`,
  )
const mouse = (x, y, type = 'mouseMoved') =>
  cdp('Input.dispatchMouseEvent', {
    type,
    x,
    y,
    button: type === 'mouseMoved' ? 'none' : 'left',
    clickCount: type === 'mouseMoved' ? 0 : 1,
  })

// this browser remembers an older firmware in the module: its banner is up throughout
await js(
  `localStorage.setItem(${JSON.stringify(STORAGE_KEY.fwTarget)}, ${JSON.stringify(JSON.stringify({ v: 1, version: 'v2.3', from: 'read' }))})`,
)
await cdp('Page.reload')
const banner = () => js(`!!document.querySelector('.release-notice') || null`)
await until('the firmware banner', banner, 30000)
assert.equal(
  await js(
    `getComputedStyle(document.querySelector('.release-notice')).position`,
  ),
  'static',
  'a warning is part of the page',
)

const EDITOR = 'section.instrument'
await pick('Harp')
const before = await topOf(EDITOR)
await key('z')
const text = (await until('the Undid toast', () => notice())).replace(/×$/, '')
const life = toastMs(text, false)
const shown = await look(EDITOR)
assert.ok(shown.top && shown.whole, 'on top and whole over the editor')
assert.equal(shown.under, before, 'the editor did not move')
await sleep(life + 1000)
assert.equal(await notice(), null, `gone after ${life} ms`)

// the pointer on it holds it; away from it, its time starts again
await key('y')
await until('the Redid toast', () => notice())
await mouse(shown.x, shown.y)
await sleep(life + 1000)
assert.ok(await notice(), 'it waits under the pointer')
await mouse(2, 2)
await sleep(life + 1000)
assert.equal(await notice(), null, 'gone once the pointer left')

for (const [name, opener, root] of [
  ['instrument library', TITLE.browse, '#browser'],
  ['patch library', TITLE.patchLibrary, '#patch-library'],
]) {
  await js(`document.querySelector('button[title="${opener}"]').click()`)
  await until(`the ${name}`, () =>
    js(`!!document.querySelector('${root}') || null`),
  )
  const list = `${root} .library-body > *`
  const at = await topOf(list)
  await key(name === 'patch library' ? 'y' : 'z')
  await until(`a toast over the ${name}`, () => notice())
  const over = await look(list)
  assert.ok(over.top && over.whole, `on top and whole over the ${name}`)
  assert.equal(over.under, at, `the ${name} did not move`)
  const [x, y] = await js(
    `(() => { const r = document.querySelector('.toast .x-button').getBoundingClientRect(); return [r.left + r.width / 2, r.top + r.height / 2] })()`,
  )
  await mouse(x, y)
  await mouse(x, y, 'mousePressed')
  await mouse(x, y, 'mouseReleased')
  await until(
    `× closes it over the ${name}`,
    async () => (await notice()) === null || null,
  )
  await js(
    `document.querySelector('${root}').closest('[role=dialog]').querySelector('button[title="Close"]').click()`,
  )
}
assert.ok(await banner(), 'the firmware banner still waits for an answer')

assert.deepEqual(b.exceptions, [], `page errors: ${b.exceptions.join(' | ')}`)
console.log(
  'ok - toasts: over the page and both libraries, moving nothing; they leave alone, wait under the pointer, close with ×; a warning stays',
)
await b.close()
process.exit(0)
