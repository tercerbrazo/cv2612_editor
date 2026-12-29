// A control the target firmware lacks stays editable, is marked, says which firmware has it, and sends
// nothing; one notice over the editor names the firmware; picking one that has it sends it.
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import {
  nextBuild,
  parseCatalog,
  versionKey,
} from '../src/flasher/firmwareCatalog.ts'
import { FW_VERSION_LATEST } from '../src/utils/firmwareVersion.gen.ts'
import { knows, PARAM_SINCE } from '../src/utils/fwFeatures.ts'
import { gateNoticeText } from '../src/utils/fwGateText.ts'
import {
  SETTING_PARAM_MIDI_CC,
  SETTINGS_CHANNEL,
} from '../src/utils/settingsCC.ts'
import { STORAGE_KEY } from '../src/utils/storage.ts'
import {
  drainWire,
  selectOption,
  startBrowser,
  until,
} from './browser-harness.mjs'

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
await selectOption(
  js,
  `document.querySelector('nav.midi select.out')`,
  'fout',
  'MIDI Out',
)

const failures = []
const SPREAD = `${0xb0 | SETTINGS_CHANNEL}:${SETTING_PARAM_MIDI_CC.SPREAD}`
const spread = `document.querySelector('[data-param="sp"]')`
const tab = (name) =>
  js(
    `[...document.querySelectorAll('.app-header a[data-view]')].find((a) => a.textContent.trim() === ${JSON.stringify(name)}).click()`,
  )
// sets the spread slider as a user drag would, then everything sent for it
const dragSpread = async (v, sends) => {
  await js('window.__all = []')
  await js(
    `(() => { const i = ${spread}.querySelector('input'); Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(i, '${v}'); i.dispatchEvent(new Event('input', { bubbles: true })) })()`,
  )
  await drainWire(js, 'window.__all.length', { what: `spread ${v}`, sends })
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

// nothing flashed or picked: the latest stable; then the newest release without spread, picked
const CATALOG = parseCatalog(
  JSON.parse(
    readFileSync(new URL('../public/firmware/manifest.json', import.meta.url)),
  ),
)
const OLD = CATALOG.firmwares
  .map((f) => f.version)
  .sort((a, b) => versionKey(b) - versionKey(a))
  .find((v) => !knows(v, PARAM_SINCE.sp))
if (!OLD) failures.push('fixture: no release in the catalog lacks spread')
await tab('System')
const byDefault = await until('the release list', () =>
  js(`document.querySelector('[data-ui="fw-target"] select')?.value ?? null`),
)
if (byDefault !== FW_VERSION_LATEST)
  failures.push(
    `nothing picked: the target is ${byDefault}, not the latest stable ${FW_VERSION_LATEST}`,
  )
await tab('Editor')
await pickTarget(OLD)
const locked = await js(
  `({ disabled: ${spread}.querySelector('input').disabled, cls: ${spread}.className, title: ${spread}.dataset.title })`,
)
if (locked.disabled || !locked.cls.includes('fw-locked'))
  failures.push(
    `${OLD} target: spread disabled or unmarked ${JSON.stringify(locked)}`,
  )
if (
  !locked.title.includes(`Needs module firmware ${PARAM_SINCE.sp}`) ||
  !locked.title.includes('not sent') ||
  !locked.title.startsWith('Spread: thickens the sound.')
)
  failures.push(
    `${OLD} target: spread does not say which firmware has it: ${locked.title}`,
  )
const pm = await js(
  `document.querySelector('[data-param="pm"] select').disabled`,
)
if (pm) failures.push(`${OLD} target: play mode disabled, every release has it`)
const lockedSent = await dragSpread(9, false)
if (lockedSent.length)
  failures.push(`${OLD} target: spread sent ${JSON.stringify(lockedSent)}`)
if ((await js(`${spread}.querySelector('input').value`)) !== '9')
  failures.push(`${OLD} target: spread not editable`)
// the notice as the real table and catalog write it: controls only a test build has count too
const released = Object.values(PARAM_SINCE).filter((s) => s !== 'next')
const newest = released.sort((a, b) => versionKey(b) - versionKey(a))[0]
const nextLabel = nextBuild(CATALOG)?.label ?? null
const expected = (version, from) =>
  gateNoticeText({ version, from, unknown: false }, nextLabel)
const notice = () =>
  js(`document.querySelector('.fw-gate-notice')?.textContent ?? null`)
const said = await notice()
const stableText = expected(OLD, 'pick')
if (stableText === null || said !== stableText)
  failures.push(
    `${OLD} target: notice ${JSON.stringify(said)}, expected ${JSON.stringify(stableText)}`,
  )

// a firmware that has it: enabled, and its CC goes out
await pickTarget(PARAM_SINCE.sp)
const open = await js(`${spread}.className`)
if (open.includes('fw-locked'))
  failures.push(`target ${PARAM_SINCE.sp}: spread still marked`)
const sent = await dragSpread(11, true)
if (!sent.some((m) => m[2] > 0))
  failures.push(
    `target ${PARAM_SINCE.sp}: spread not sent ${JSON.stringify(sent)}`,
  )

// the newest release: no notice, unless a test build has controls it lacks
await pickTarget(newest)
const newestSaid = await notice()
if (newestSaid !== expected(newest, 'pick'))
  failures.push(
    `target ${newest}: notice ${JSON.stringify(newestSaid)}, expected ${JSON.stringify(expected(newest, 'pick'))}`,
  )

// back to one that lacks it: marked again, the value kept
await pickTarget(OLD)
const back = await js(
  `({ cls: ${spread}.className, value: ${spread}.querySelector('input').value })`,
)
if (!back.cls.includes('fw-locked') || back.value !== '11')
  failures.push(
    `back to ${OLD}: ${JSON.stringify(back)} (marked, value kept at 11)`,
  )

// older than every release (no stamp would be the first): even a first-release dropdown is marked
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
  `(() => { const d = document.querySelector('[data-param="pm"]'); return { disabled: d.querySelector('select').disabled, cls: d.className, title: d.dataset.title } })()`,
)
if (
  pmLocked.disabled ||
  !pmLocked.cls.includes('fw-locked') ||
  !pmLocked.title.includes(`Needs module firmware ${PARAM_SINCE.pm}`) ||
  !pmLocked.title.startsWith('Play Mode')
)
  failures.push(`target v1.9: play mode not locked ${JSON.stringify(pmLocked)}`)

const errors = [
  ...b.exceptions,
  ...b.console.filter((c) => c.startsWith('error')),
]
if (errors.length) failures.push(`page errors: ${errors.join(' | ')}`)
assert.deepEqual(failures, [], failures.join('\n'))
console.log(
  `ok - fw gate: spread editable, marked and unsent on ${OLD} (default ${FW_VERSION_LATEST}), says ${PARAM_SINCE.sp}; notice as the table and catalog write it; picked ${PARAM_SINCE.sp} it sends; ${newest}: its notice, if any; back, marked with its value; no page errors`,
)
await b.close()
process.exit(0)
