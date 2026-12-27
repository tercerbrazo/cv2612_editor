// A control the target firmware lacks is disabled, says which firmware has it, and sends nothing;
// picking a firmware that has it on the System page turns it back on.
import assert from 'node:assert/strict'
import { FW_VERSION_LATEST } from '../src/utils/firmwareVersion.gen.ts'
import { PARAM_SINCE } from '../src/utils/fwFeatures.ts'
import { MORPH_PRESETS } from '../src/utils/morphOptions.gen.ts'
import {
  MENU_TEXT,
  OPTION,
  PRESET_LABEL,
  setField,
} from '../src/utils/morphOptions.ts'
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
const lockedSent = await dragSpread(9, false)
if (lockedSent.length)
  failures.push(`stable target: spread sent ${JSON.stringify(lockedSent)}`)

// a firmware that has it: enabled, and its CC goes out
await pickTarget(PARAM_SINCE.sp)
const open = await js(`${spread}.querySelector('input').disabled`)
if (open) failures.push(`target ${PARAM_SINCE.sp}: spread still disabled`)
const sent = await dragSpread(11, true)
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

// the morph menu: locked on a release without it; on main a preset sends its code on CC 41, and an
// option no preset has reads Custom, with the timing rows it fixes locked
const MORPH = `${0xb0 | SETTINGS_CHANNEL}:${SETTING_PARAM_MIDI_CC.MORPH_OPTIONS}`
const morph = `document.querySelector('.morph-options')`
const morphLocked = await js(
  `${morph}.classList.contains('fw-locked') && ${morph}.querySelector('select').disabled`,
)
if (!morphLocked) failures.push('target v1.9: the morph menu is not locked')
await js(
  `localStorage.setItem(${JSON.stringify(STORAGE_KEY.fwTarget)}, JSON.stringify({ v: 1, version: 'main', from: 'pick' }))`,
)
await js('window.__old = true')
await cdp('Page.reload')
await until(
  'the editor on main',
  () =>
    js(
      `(!window.__old && !!document.querySelector('.morph-options select:not([disabled])')) || null`,
    ),
  30000,
)
const morphSent = async (sel, v) => {
  await js('window.__all = []')
  await js(
    `(() => { const s = ${sel}; Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, 'value').set.call(s, '${v}'); s.dispatchEvent(new Event('change', { bubbles: true })) })()`,
  )
  await drainWire(js, 'window.__all.length', {
    what: `morph ${v}`,
    sends: true,
  })
  return (await js('window.__all'))
    .filter((m) => `${m[0]}:${m[1]}` === MORPH)
    .map((m) => m[2])
}
const preset = MORPH_PRESETS.find((p) => p.id === 'glide-struct-note')
const presetSent = await morphSent(
  `${morph}.querySelector('select')`,
  preset.id,
)
if (presetSent.at(-1) !== preset.code)
  failures.push(
    `main: preset ${preset.id} sent ${JSON.stringify(presetSent)}, want ${preset.code}`,
  )
const rows = `[...${morph}.querySelectorAll('.morph-row.fw-locked')].map((r) => r.dataset.option)`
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
  after.shown !== MENU_TEXT.custom.en ||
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
// the help language switch reads the menu in Spanish: presets, rows and the reason a row is grey
await js(`document.querySelector('.lang-switch input[value="es"]').click()`)
const es = await until(
  'the morph menu in Spanish',
  () =>
    js(
      `(() => { const m = ${morph}; const t = m.querySelector('.morph-advanced summary').textContent; return t === ${JSON.stringify(MENU_TEXT.advanced.es)} ? { options: [...m.querySelector('select').options].map((o) => o.text), label: m.querySelector('.morph-row[data-option="velocity"] label').textContent, why: m.querySelector('.morph-row[data-option="mdf"] small').textContent } : null })()`,
    ),
  10000,
)
const wantEs = [
  ...MORPH_PRESETS.map((p) => PRESET_LABEL[p.id].es),
  MENU_TEXT.custom.es,
]
if (
  es.options.join() !== wantEs.join() ||
  es.label !== OPTION.velocity.label.es ||
  !es.why.includes(OPTION.keep.label.es)
)
  failures.push(`main, Spanish: ${JSON.stringify(es)}`)
await js(`document.querySelector('.lang-switch input[value="en"]').click()`)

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
  `ok - fw gate: spread disabled and unsent on ${FW_VERSION_LATEST}, says ${PARAM_SINCE.sp}; picked ${PARAM_SINCE.sp} it sends; back, disabled with its value; morph locked on v1.9, on main a preset sends its code and keep reads Custom with the timing rows locked, velocity greyed until keep and then sent; the menu reads Spanish with the help language; no release list says so and keeps main; no page errors`,
)
await b.close()
process.exit(0)
