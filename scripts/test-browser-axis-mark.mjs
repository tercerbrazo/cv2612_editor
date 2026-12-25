// The X/Y/Z mark on a slider names the axis the firmware lets drive it, in its order and play mode.
import assert from 'node:assert/strict'
import { getParamBindingIndex } from '../src/utils/paramsHelpers.ts'
import { PlayModeEnum } from '../src/utils/playModes.gen.ts'
import { STORAGE_KEY } from '../src/utils/storage.ts'
import { startBrowser, until } from './browser-harness.mjs'

const b = await startBrowser({
  port: Number(process.env.BROWSER_TEST_PORT) || 4621,
})
const { js, cdp } = b
const KEY = JSON.stringify(STORAGE_KEY.lastState)
const fbMark = `[...document.querySelectorAll('.slider')].find((s) => s.querySelector('label')?.firstChild?.textContent === 'fb')?.querySelector('label i')`
// window.__old marks the page before a reload
const editorUp = () =>
  until(
    'the fb slider',
    () => js(`(!window.__old && !!${fbMark}) || null`),
    30000,
  )
await cdp('Page.navigate', { url: `${b.origin}/` })
await editorUp()
// an edit saves the state the cases below rewrite
await js(
  `(() => { const s = [...document.querySelectorAll('.dropdown')].find((d) => d.querySelector('label')?.textContent === 'pm').querySelector('select'); Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, 'value').set.call(s, '${PlayModeEnum.POLY}'); s.dispatchEvent(new Event('change', { bubbles: true })) })()`,
)
await until('a saved state', () => js(`!!localStorage.getItem(${KEY}) || null`))

const fb = getParamBindingIndex('fb', 0)
const failures = []
for (const [what, pm, axes, want] of [
  ['bound to X and Z', PlayModeEnum.MONO, [0, 2], 'x'],
  ['bound to Y and Z in DUO, Y muted', PlayModeEnum.DUO, [1, 2], 'z'],
  ['bound to Y only in DUO', PlayModeEnum.DUO, [1], 'y blocked'],
  ['bound to Z only in TRIO', PlayModeEnum.TRIO, [2], 'z blocked'],
  ['bound to nothing', PlayModeEnum.MONO, [], ''],
]) {
  await js(
    `(() => { const s = JSON.parse(localStorage.getItem(${KEY})); s.settings.pm = ${pm}; s.bindings = [0, 1, 2].map((a) => ${JSON.stringify(axes)}.includes(a) ? [${fb}] : []); localStorage.setItem(${KEY}, JSON.stringify(s)) })()`,
  )
  await js('window.__old = true')
  await cdp('Page.reload')
  await editorUp()
  const got = (await js(`${fbMark}.className`)).trim().replace(/\s+/g, ' ')
  if (got !== want) failures.push(`fb ${what}: mark "${got}", want "${want}"`)
}

const errors = [
  ...b.exceptions,
  ...b.console.filter((c) => c.startsWith('error')),
]
if (errors.length) failures.push(`page errors: ${errors.join(' | ')}`)
assert.deepEqual(failures, [], failures.join('\n'))
console.log(
  'ok - axis mark: X over Z, Z over a muted Y, a muted-only axis marked blocked, none unmarked; no page errors',
)
await b.close()
process.exit(0)
