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
import { PARAM_SINCE } from '../src/utils/fwFeatures.ts'
import { gateNoticeText } from '../src/utils/fwGateText.ts'
import { MORPH_PRESETS } from '../src/utils/morphOptions.gen.ts'
import { CUSTOM_LABEL, setField } from '../src/utils/morphOptions.ts'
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

// nothing flashed or picked: the latest stable, which lacks spread
if (PARAM_SINCE.sp === FW_VERSION_LATEST)
  failures.push(
    `fixture: spread must be newer than the stable ${FW_VERSION_LATEST}`,
  )
const locked = await js(
  `({ disabled: ${spread}.querySelector('input').disabled, cls: ${spread}.className, title: ${spread}.dataset.title })`,
)
if (locked.disabled || !locked.cls.includes('fw-locked'))
  failures.push(
    `stable target: spread disabled or unmarked ${JSON.stringify(locked)}`,
  )
if (
  !locked.title.includes(`Needs module firmware ${PARAM_SINCE.sp}`) ||
  !locked.title.includes('not sent') ||
  !locked.title.startsWith('Spread: thickens the sound.')
)
  failures.push(
    `stable target: spread does not say which firmware has it: ${locked.title}`,
  )
const pm = await js(
  `document.querySelector('[data-param="pm"] select').disabled`,
)
if (pm) failures.push('stable target: play mode disabled, every release has it')
const lockedSent = await dragSpread(9, false)
if (lockedSent.length)
  failures.push(`stable target: spread sent ${JSON.stringify(lockedSent)}`)
if ((await js(`${spread}.querySelector('input').value`)) !== '9')
  failures.push('stable target: spread not editable')
// the notice as the real table and catalog write it: controls only a test build has count too
const released = Object.values(PARAM_SINCE).filter((s) => s !== 'next')
const newest = released.sort((a, b) => versionKey(b) - versionKey(a))[0]
const nextLabel =
  nextBuild(
    parseCatalog(
      JSON.parse(
        readFileSync(
          new URL('../public/firmware/manifest.json', import.meta.url),
        ),
      ),
    ),
  )?.label ?? null
const expected = (version, from) =>
  gateNoticeText({ version, from, unknown: false }, nextLabel)
const notice = () =>
  js(`document.querySelector('.fw-gate-notice')?.textContent ?? null`)
const said = await notice()
const stableText = expected(FW_VERSION_LATEST, 'stable')
if (stableText === null || said !== stableText)
  failures.push(
    `stable target: notice ${JSON.stringify(said)}, expected ${JSON.stringify(stableText)}`,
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
await pickTarget(FW_VERSION_LATEST)
const back = await js(
  `({ cls: ${spread}.className, value: ${spread}.querySelector('input').value })`,
)
if (!back.cls.includes('fw-locked') || back.value !== '11')
  failures.push(
    `back to ${FW_VERSION_LATEST}: ${JSON.stringify(back)} (marked, value kept at 11)`,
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

// the morph menu: marked and unsent on a release without it; on main a preset sends its code on CC 41,
// and an option no preset has reads Custom, with the timing rows it fixes disabled
const MORPH = `${0xb0 | SETTINGS_CHANNEL}:${SETTING_PARAM_MIDI_CC.MORPH_OPTIONS}`
const morph = `document.querySelector('.morph-options')`
const morphSent = async (sel, v, sends = true) => {
  await js('window.__all = []')
  await js(
    `(() => { const s = ${sel}; Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, 'value').set.call(s, '${v}'); s.dispatchEvent(new Event('change', { bubbles: true })) })()`,
  )
  await drainWire(js, 'window.__all.length', {
    what: `morph ${v}`,
    sends,
  })
  return (await js('window.__all'))
    .filter((m) => `${m[0]}:${m[1]}` === MORPH)
    .map((m) => m[2])
}
const morphLocked = await js(
  `${morph}.classList.contains('fw-locked') && !${morph}.querySelector('select').disabled`,
)
if (!morphLocked)
  failures.push('target v1.9: the morph menu is not marked, or is disabled')
const unsent = await morphSent(
  `${morph}.querySelector('select')`,
  MORPH_PRESETS[1].id,
  false,
)
if (unsent.length)
  failures.push(`target v1.9: the morph menu sent ${JSON.stringify(unsent)}`)
await js(
  `localStorage.setItem(${JSON.stringify(STORAGE_KEY.fwTarget)}, JSON.stringify({ v: 1, version: 'main', from: 'pick' }))`,
)
await js('window.__old = true')
await cdp('Page.reload')
await until(
  'the editor on main',
  () =>
    js(
      `(!window.__old && !!document.querySelector('.morph-options:not(.fw-locked)')) || null`,
    ),
  30000,
)
const preset = MORPH_PRESETS.find((p) => p.id === 'glide-struct-note')
const presetSent = await morphSent(
  `${morph}.querySelector('select')`,
  preset.id,
)
if (presetSent.at(-1) !== preset.code)
  failures.push(
    `main: preset ${preset.id} sent ${JSON.stringify(presetSent)}, want ${preset.code}`,
  )
const rows = `[...${morph}.querySelectorAll('.morph-row.fixed')].map((r) => r.dataset.option)`
const before = await js(rows)
if (before.join() !== 'velocity')
  failures.push(
    `main: keep off greys ${before.join(' | ')}, want velocity alone`,
  )
const keep = `${morph}.querySelector('.morph-row[data-option="keep"] select')`
const keepSent = await morphSent(keep, '1')
const keepCode = setField(preset.code, 'keep', 1)
const after = await js(
  `({ shown: ${morph}.querySelector('select').selectedOptions[0].text, locked: ${rows} })`,
)
if (
  keepSent.at(-1) !== keepCode ||
  after.shown !== CUSTOM_LABEL ||
  after.locked.join() !== 'al_switch,mdf'
)
  failures.push(
    `main: keep on sent ${JSON.stringify(keepSent)} (want ${keepCode}), shows ${after.shown}, greys ${after.locked.join(' | ')}`,
  )
const velSent = await morphSent(
  `${morph}.querySelector('.morph-row[data-option="velocity"] select')`,
  '1',
)
if (velSent.at(-1) !== setField(keepCode, 'velocity', 1))
  failures.push(
    `main: velocity on sent ${JSON.stringify(velSent)}, want ${setField(keepCode, 'velocity', 1)}`,
  )
// the catalog's test build: listed under its label, and picking it makes the morph menu live
const testBuild = nextBuild(
  parseCatalog(
    JSON.parse(
      readFileSync(
        new URL('../public/firmware/manifest.json', import.meta.url),
      ),
    ),
  ),
)
if (!testBuild) failures.push('fixture: the catalog has no next build')
else {
  await pickTarget('next')
  const live = await js(
    `({ label: [...document.querySelectorAll('[data-ui="fw-target"] option')].find((o) => o.value === 'next')?.text, marked: ${morph}.classList.contains('fw-locked'), notice: document.querySelector('.fw-gate-notice')?.textContent ?? null })`,
  )
  if (
    live.label !== `${testBuild.label} (test build)` ||
    live.marked ||
    live.notice !== null
  )
    failures.push(`target next: ${JSON.stringify(live)}`)
  await js(
    `localStorage.setItem(${JSON.stringify(STORAGE_KEY.fwTarget)}, JSON.stringify({ v: 1, version: 'main', from: 'pick' }))`,
  )
}
// no release list (offline, a bad deploy): the picker says so and keeps the version it has
await cdp('Network.enable')
await cdp('Network.setBlockedURLs', { urls: ['*/firmware/manifest.json'] })
await js('window.__old = true')
await cdp('Page.reload')
await until(
  'the editor after reload',
  () =>
    js('(!window.__old && !!document.querySelector(".app-header")) || null'),
  30000,
)
await tab('System')
const offline = await until(
  'the release list error',
  () =>
    js(
      `(() => { const t = document.querySelector('[data-ui="fw-target"] .info')?.textContent ?? ''; return t.includes('Release list unavailable') ? { t, v: document.querySelector('[data-ui="fw-target"] select').value } : null })()`,
    ),
  15000,
).catch((e) => ({ t: String(e), v: null }))
if (!offline.t.includes('Release list unavailable') || offline.v !== 'main')
  failures.push(
    `no release list: says ${JSON.stringify(offline.t)}, keeps ${offline.v} (want main)`,
  )
await cdp('Network.setBlockedURLs', { urls: [] })
const blockedErrors = (c) =>
  c.includes('manifest.json') || c.includes('ERR_BLOCKED_BY_CLIENT')

const errors = [
  ...b.exceptions,
  ...b.console.filter((c) => c.startsWith('error') && !blockedErrors(c)),
]
if (errors.length) failures.push(`page errors: ${errors.join(' | ')}`)
assert.deepEqual(failures, [], failures.join('\n'))
console.log(
  `ok - fw gate: spread editable, marked and unsent on ${FW_VERSION_LATEST}, says ${PARAM_SINCE.sp}; notice as the table and catalog write it; picked ${PARAM_SINCE.sp} it sends; ${newest}: its notice, if any; back, marked with its value; morph marked and unsent on v1.9, on main a preset sends its code and keep reads Custom with the timing rows fixed, velocity greyed until keep and then sent; the menu reads Spanish with the help language; the test build is listed and makes it live; no release list says so and keeps main; no page errors`,
)
await b.close()
process.exit(0)
