// The «Undid / Redid» notice leaves on its own, and a library popup opened after it does not show it.
import assert from 'node:assert/strict'
import { BRIEF_NOTICE_MS } from '../src/notice-timing.ts'
import { TITLE } from '../src/section-actions.ts'
import { STORAGE_KEY } from '../src/utils/storage.ts'
import { sleep, startBrowser, until } from './browser-harness.mjs'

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
const notice = (within = 'document') =>
  js(
    `[...${within}.querySelectorAll('.share-notice')].map((n) => n.textContent).find((t) => /^(Undid|Redid)/.test(t)) ?? null`,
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
  await js(
    `(() => { const sel = document.querySelector('section.instrument nav.section-bar > select'); sel.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true })); const o = [...sel.options].find((o) => o.textContent === ${JSON.stringify(name)}); Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, 'value').set.call(sel, o.value); sel.dispatchEvent(new Event('change', { bubbles: true })) })()`,
  )
  await until(`${name} picked`, async () => (await doc()) !== before || null)
}

const failures = []
await pick('Harp')
await key('z')
await until('the Undid notice', () => notice())

const POPUPS = [
  ['instrument library', TITLE.browse, '#browser'],
  ['patch library', TITLE.patchLibrary, '#patch-library'],
]
for (const [name, opener, root] of POPUPS) {
  await pick('Trumpet')
  await key('z')
  await until('the Undid notice', () => notice())
  await js(`document.querySelector('button[title="${opener}"]').click()`)
  await until(`the ${name}`, () =>
    js(`!!document.querySelector('${root}') || null`),
  )
  const shown = await notice(`document.querySelector('${root}')`)
  if (shown) failures.push(`the ${name}, opened after it, shows «${shown}»`)
  await js(
    `document.querySelector('${root}').closest('[role=dialog]').querySelector('button[title="Close"]').click()`,
  )
  await until(`the ${name} closed`, () =>
    js(`!document.querySelector('${root}') || null`),
  )
}

await key('y')
await until('the Redid notice', () => notice())
await sleep(BRIEF_NOTICE_MS + 1000)
const left = await notice()
if (left) failures.push(`«${left}» still on screen after ${BRIEF_NOTICE_MS} ms`)

assert.deepEqual(failures, [], failures.join('\n'))
assert.deepEqual(b.exceptions, [], `page errors: ${b.exceptions.join(' | ')}`)
console.log(
  `ok - the Undid/Redid notice leaves after ${BRIEF_NOTICE_MS} ms and stays out of popups opened later`,
)
await b.close()
process.exit(0)
