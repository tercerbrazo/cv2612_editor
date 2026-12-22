// A control the target firmware lacks is disabled, says which firmware has it, and sends nothing;
// picking a firmware that has it on the System page turns it back on.
import assert from 'node:assert/strict'
import { FW_VERSION_LATEST } from '../src/utils/firmwareVersion.gen.ts'
import { PARAM_SINCE } from '../src/utils/fwFeatures.ts'
import {
  SETTING_PARAM_MIDI_CC,
  SETTINGS_CHANNEL,
} from '../src/utils/settingsCC.ts'
import { STORAGE_KEY } from '../src/utils/storage.ts'
import { sleep, startBrowser, until } from './browser-harness.mjs'

const b = await startBrowser({
  port: Number(process.env.BROWSER_TEST_PORT) || 4622,
})
const { js, cdp } = b
await cdp('Page.addScriptToEvaluateOnNewDocument', {
  source: `(() => {
    window.__all = []
    const out = { id: 'fout', name: 'Gate Out', state: 'connected', connection: 'open', type: 'output', send(d) { window.__all.push(Array.from(d)) }, open: async () => out, close: async () => out, addEventListener() {}, removeEventListener() {} }
    const ma = { inputs: new Map(), outputs: new Map([['fout', out]]), sysexEnabled: true, onstatechange: null, addEventListener() {}, removeEventListener() {} }
    navigator.requestMIDIAccess = async () => ma
  })()`,
})
await cdp('Page.navigate', { url: `${b.origin}/` })
await until(
  'the editor',
  () => js(`!!document.querySelector('nav.midi select.out') || null`),
  30000,
)
await js(
  `(() => { const s = document.querySelector('nav.midi select.out'); Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, 'value').set.call(s, 'fout'); s.dispatchEvent(new Event('change', { bubbles: true })) })()`,
)

const failures = []
const SPREAD = `${0xb0 | SETTINGS_CHANNEL}:${SETTING_PARAM_MIDI_CC.SPREAD}`
const spread = `document.querySelector('[data-param="sp"]')`
const tab = (name) =>
  js(
    `[...document.querySelectorAll('nav.view-tabs a')].find((a) => a.textContent.trim() === ${JSON.stringify(name)}).click()`,
  )
const drained = async () => {
  let last = -1
  await until('the wire drained', async () => {
    await sleep(500)
    const n = await js('window.__all.length')
    const still = n === last
    last = n
    return still || null
  })
}
// sets the spread slider as a user drag would, then everything sent for it
const dragSpread = async (v) => {
  await js('window.__all = []')
  await js(
    `(() => { const i = ${spread}.querySelector('input'); Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(i, '${v}'); i.dispatchEvent(new Event('input', { bubbles: true })) })()`,
  )
  await drained()
  return (await js('window.__all')).filter((m) => `${m[0]}:${m[1]}` === SPREAD)
}
const pickTarget = async (v) => {
  await tab('System')
  const sel = `document.querySelector('[data-ui="fw-target"] select')`
  await until('the release list', () =>
    js(`[...${sel}.options].some((o) => o.value === '${v}') || null`),
  )
  await js(
    `(() => { const s = ${sel}; Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, 'value').set.call(s, '${v}'); s.dispatchEvent(new Event('change', { bubbles: true })) })()`,
  )
  await tab('Editor')
}

// nothing flashed or picked: the latest stable, which lacks spread
if (PARAM_SINCE.sp === FW_VERSION_LATEST)
  failures.push(
    `fixture: spread must be newer than the stable ${FW_VERSION_LATEST}`,
  )
const locked = await js(
  `({ disabled: ${spread}.querySelector('input').disabled, cls: ${spread}.className, title: ${spread}.dataset.title })`,
)
if (!locked.disabled || !locked.cls.includes('fw-locked'))
  failures.push(`stable target: spread not disabled ${JSON.stringify(locked)}`)
if (!locked.title.includes(`Needs module firmware ${PARAM_SINCE.sp}`))
  failures.push(
    `stable target: spread does not say which firmware has it: ${locked.title}`,
  )
const pm = await js(
  `document.querySelector('[data-param="pm"] select').disabled`,
)
if (pm) failures.push('stable target: play mode disabled, every release has it')
const lockedSent = await dragSpread(9)
if (lockedSent.length)
  failures.push(`stable target: spread sent ${JSON.stringify(lockedSent)}`)

// a firmware that has it: enabled, and its CC goes out
await pickTarget(PARAM_SINCE.sp)
const open = await js(`${spread}.querySelector('input').disabled`)
if (open) failures.push(`target ${PARAM_SINCE.sp}: spread still disabled`)
const sent = await dragSpread(11)
if (!sent.some((m) => m[2] > 0))
  failures.push(
    `target ${PARAM_SINCE.sp}: spread not sent ${JSON.stringify(sent)}`,
  )

// back to one that lacks it: disabled again, the value kept
await pickTarget(FW_VERSION_LATEST)
const back = await js(
  `({ disabled: ${spread}.querySelector('input').disabled, value: ${spread}.querySelector('input').value })`,
)
if (!back.disabled || back.value !== '11')
  failures.push(
    `back to ${FW_VERSION_LATEST}: ${JSON.stringify(back)} (disabled, value kept at 11)`,
  )

// older than every release (no stamp would be the first): even a first-release dropdown is disabled
await js(
  `localStorage.setItem(${JSON.stringify(STORAGE_KEY.fwTarget)}, JSON.stringify({ v: 1, version: 'v1.9', from: 'pick' }))`,
)
// window.__old marks the page before the reload
await js('window.__old = true')
await cdp('Page.reload')
await until(
  'the editor again',
  () =>
    js(
      `(!window.__old && !!document.querySelector('[data-param="pm"] select')) || null`,
    ),
  30000,
)
const pmLocked = await js(
  `(() => { const d = document.querySelector('[data-param="pm"]'); return { disabled: d.querySelector('select').disabled, title: d.dataset.title } })()`,
)
if (
  !pmLocked.disabled ||
  !pmLocked.title.includes(`Needs module firmware ${PARAM_SINCE.pm}`)
)
  failures.push(`target v1.9: play mode not locked ${JSON.stringify(pmLocked)}`)

const errors = [
  ...b.exceptions,
  ...b.console.filter((c) => c.startsWith('error')),
]
if (errors.length) failures.push(`page errors: ${errors.join(' | ')}`)
assert.deepEqual(failures, [], failures.join('\n'))
console.log(
  `ok - fw gate: spread disabled and unsent on ${FW_VERSION_LATEST}, says ${PARAM_SINCE.sp}; picked ${PARAM_SINCE.sp} it sends; back, disabled with its value; no page errors`,
)
await b.close()
process.exit(0)
