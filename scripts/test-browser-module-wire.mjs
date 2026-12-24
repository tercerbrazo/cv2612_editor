// What reaches the module: a letter after a new receive channel, a factory reset, the Monitor's held stimuli.
import assert from 'node:assert/strict'
import { MidiChannelEnum } from '../src/utils/fwEnums.gen.ts'
import { MidiCommands } from '../src/utils/midiCommands.gen.ts'
import { MOD_W_CC, SCENE_W_CC } from '../src/utils/morphScenes.gen.ts'
import { STORAGE_KEY } from '../src/utils/storage.ts'
import { buildStateMessages } from '../src/utils/syncMessages.ts'
import {
  drainWire,
  selectOption,
  startBrowser,
  until,
} from './browser-harness.mjs'

const b = await startBrowser({
  port: Number(process.env.BROWSER_TEST_PORT) || 4620,
})
const { js, cdp } = b
await cdp('Page.addScriptToEvaluateOnNewDocument', {
  source: `(() => {
    window.confirm = () => false
    window.__all = []
    const out = { id: 'fout', name: 'Wire Out', state: 'connected', connection: 'open', type: 'output', send(d) { window.__all.push(Array.from(d)) }, open: async () => out, close: async () => out, addEventListener() {}, removeEventListener() {} }
    const ma = { inputs: new Map(), outputs: new Map([['fout', out]]), sysexEnabled: true, onstatechange: null, addEventListener() {}, removeEventListener() {} }
    navigator.requestMIDIAccess = async () => ma
    let fed = false
    const port = {
      readable: null,
      writable: new WritableStream({ write() {} }),
      getInfo: () => ({ usbVendorId: 0x2341 }),
      async open() { port.readable = new ReadableStream({ start() { fed = true } }) },
      async close() { port.readable = null },
      async setSignals() {},
    }
    window.__serialOpen = () => fed
    Object.defineProperty(navigator, 'serial', {
      value: { getPorts: async () => [port], requestPort: async () => port },
    })
  })()`,
})
await cdp('Page.navigate', { url: `${b.origin}/#admin` })
await until(
  'the editor',
  () =>
    js(
      `!!document.querySelector('.app-header select.out') && !document.querySelector('.tab-notice')`,
    ),
  30000,
)

const wire = () => js('window.__all')
// what went out past `from` once the editor's queue drained; sends: whether anything must
const drained = async (from, sends, what) => {
  await drainWire(js, 'window.__all.length', { what, sends, from })
  return (await wire()).slice(from)
}
const tab = (name) =>
  js(
    `[...document.querySelectorAll('.app-header a[data-view]')].find((a) => a.textContent.trim() === ${JSON.stringify(name)}).click()`,
  )
const editorState = async () =>
  JSON.parse(
    await js(`localStorage.getItem(${JSON.stringify(STORAGE_KEY.lastState)})`),
  )
const ccKey = ([s, cc]) => `${s}:${cc}`
// the module's state as a full sync of the editor's would send it, by status:cc
const syncedValues = (st) =>
  new Map(
    buildStateMessages(st).map(([ch, cc, v]) => [ccKey([0xb0 | ch, cc]), v]),
  )
const COMMANDS = 0xbf
const failures = []

await selectOption(
  js,
  `document.querySelector('.app-header select.out')`,
  'fout',
  'MIDI Out',
)
const live = `document.querySelector('nav.section-bar button[aria-label="live"]')`
await until('Live enabled', () => js(`!${live}.disabled || null`))
await js(`${live}.click()`)
await until('Live on', () =>
  js(`${live}.getAttribute('aria-pressed') === 'true' || null`),
)

// the first click on the sounding letter after a new receive channel goes out on that channel
const rcSelect = `[...document.querySelectorAll('.dropdown')].find((d) => d.querySelector('label')?.textContent === 'rc').querySelector('select')`
const sounding = `document.querySelector('.instruments-matrix td.scene button.sounding')`
for (const [rc, ch] of [
  [MidiChannelEnum.CH5, MidiChannelEnum.CH5],
  [MidiChannelEnum.CH10, MidiChannelEnum.CH10],
  [MidiChannelEnum.OMNI, MidiChannelEnum.CH1],
]) {
  const rcFrom = (await wire()).length
  await js(
    `(() => { const s = ${rcSelect}; Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, 'value').set.call(s, '${rc}'); s.dispatchEvent(new Event('change', { bubbles: true })) })()`,
  )
  await drained(rcFrom, true, `receive channel ${rc}`)
  const sid = await js(
    `[...document.querySelectorAll('.instruments-matrix td.scene button')].indexOf(${sounding})`,
  )
  const from = (await wire()).length
  await js(`${sounding}.click()`)
  const sent = await drained(from, true, `letter after receive channel ${rc}`)
  const want = [0xb0 | ch, MOD_W_CC, SCENE_W_CC[sid]]
  if (JSON.stringify(sent) !== JSON.stringify([want]))
    failures.push(
      `receive channel ${rc}, then letter ${'ABCD'[sid]}: sent ${JSON.stringify(sent)}, want ${JSON.stringify([want])}`,
    )
}

// a factory reset sends only what a full sync of the state it leaves would send, and commands
{
  await tab('Setup')
  const panel = `document.querySelector('details.flasher.factory-reset')`
  await until('the reset panel', () => js(`!!${panel} || null`))
  await js(`${panel}.open = true`)
  await js(`${panel}.querySelector('input[type=checkbox]').click()`)
  await until('the reset armed', () =>
    js(
      `!document.querySelector('button[data-ui="factory-reset-midi"]').disabled || null`,
    ),
  )
  const from = (await wire()).length
  await js(
    `document.querySelector('button[data-ui="factory-reset-midi"]').click()`,
  )
  const sent = await drained(from, true, 'factory reset')
  const values = syncedValues(await editorState())
  const stray = sent.filter(
    (m) =>
      m[0] !== COMMANDS && m[1] !== MOD_W_CC && values.get(ccKey(m)) !== m[2],
  )
  if (sent.length < 100 || stray.length)
    failures.push(
      `factory reset: ${sent.length} messages, ${stray.length} a sync of the state after would not send: ${JSON.stringify(stray.slice(0, 5))}`,
    )
}

// a held stimulus puts back every CC it sent at the editor's value, W on Live's scene, then the CRC
{
  // a play mode Clean state changes, so putting it back shows
  await tab('Editor')
  const pmSelect = rcSelect.replace("=== 'rc'", "=== 'pm'")
  const pmFrom = (await wire()).length
  await js(
    `(() => { const s = ${pmSelect}; Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, 'value').set.call(s, '3'); s.dispatchEvent(new Event('change', { bubbles: true })) })()`,
  )
  await drained(pmFrom, true, 'play mode 3')
  if ((await editorState()).settings.pm !== 3)
    failures.push('fixture: play mode 3 set in the editor')
  await tab('Monitor')
  const button = (name) =>
    `[...document.querySelectorAll('.stimuli button')].find((b) => b.textContent.includes(${JSON.stringify(name)}))`
  for (const [name, off] of [
    ['Sine patch', (n) => js(`${button(n)}.click()`)],
    ['Clean state', (n) => js(`${button(n)}.click()`)],
    ['Sine patch', () => tab('Editor')],
  ]) {
    await until(`the ${name} button`, () => js(`!!${button(name)} || null`))
    const from = (await wire()).length
    await js(`${button(name)}.click()`)
    const on = await drained(from, true, `${name} on`)
    await off(name)
    const back = await drained(from + on.length, true, `${name} off`)
    const st = await editorState()
    const values = syncedValues(st)
    const last = new Map(back.map((m) => [ccKey(m), m[2]]))
    const notBack = on.filter(
      (m) =>
        m[0] !== COMMANDS &&
        m[1] !== MOD_W_CC &&
        last.get(ccKey(m)) !== values.get(ccKey(m)),
    )
    if (!on.length || notBack.length)
      failures.push(
        `${name}: ${on.length} sent, ${notBack.length} not put back at the editor's value: ${JSON.stringify(notBack.slice(0, 5))}`,
      )
    const w = on.find((m) => m[1] === MOD_W_CC)
    if (w) {
      const rc = st.settings.rc === MidiChannelEnum.OMNI ? 0 : st.settings.rc
      const sid = await js(
        `JSON.parse(localStorage.getItem(${JSON.stringify(STORAGE_KEY.lastCell)}))?.sid ?? 0`,
      )
      const wBack = back.filter((m) => m[1] === MOD_W_CC).at(-1)
      if (
        JSON.stringify(wBack) !==
        JSON.stringify([0xb0 | rc, MOD_W_CC, SCENE_W_CC[sid]])
      )
        failures.push(
          `${name}: W back as ${JSON.stringify(wBack)}, not on Live's scene ${'ABCD'[sid]}`,
        )
    }
    const crc = back.filter((m) => m[0] === COMMANDS).length
    if (crc < 8)
      failures.push(`${name}: ${crc} commands after, not the 8 CRC chunks`)
  }
}

// the calibration wizard puts back the settings it sent and re-sends the CRC: on Finish, Exit and leaving the Monitor
{
  const button = (name) =>
    `[...document.querySelectorAll('.monitor button')].find((b) => b.textContent.trim() === ${JSON.stringify(name)})`
  const stepIs = (title) =>
    until(`the wizard's ${title} step`, () =>
      js(
        `document.querySelector('.cal-step h4')?.textContent === ${JSON.stringify(title)} || null`,
      ),
    )
  const next = async (title) => {
    await js(`${button('Next ▶')}.click()`)
    await stepIs(title)
  }
  await tab('Monitor')
  await until('Connect serial', () =>
    js(`!!${button('Connect serial')} || null`),
  )
  await js(`${button('Connect serial')}.click()`)
  await until('the faked port open', () => js('window.__serialOpen() || null'))
  const steps = ['Jack detection', 'Y range (DUO)', 'Z range (TRIO)', 'Tuning']
  for (const [how, through, leave] of [
    ['Finish', [...steps, 'Done'], () => js(`${button('Finish')}.click()`)],
    ['Exit', steps.slice(0, -1), () => js(`${button('Exit')}.click()`)],
    ['leaving the Monitor', steps, () => tab('Editor')],
  ]) {
    await tab('Monitor')
    await until('Calibrate module enabled', () =>
      js(`${button('Calibrate module')}?.disabled === false || null`),
    )
    const from = (await drained(0, false, `before calibrating, ${how}`)).length
    await js(`${button('Calibrate module')}.click()`)
    await stepIs('Prepare')
    await next('Capture rest')
    await js(`${button('▶ Capture rest')}.click()`)
    for (const t of through) await next(t)
    await leave()
    const closed = await until('the wizard closed', () =>
      js(`!document.querySelector('.cal-mode') || null`),
    ).catch(() => false)
    if (!closed) {
      failures.push(`calibration wizard, ${how}: still open`)
      break
    }
    const sent = await drained(from, true, `calibration wizard, ${how}`)
    const values = syncedValues(await editorState())
    const isSetting = (m) =>
      (m[0] & 0xf0) === 0xb0 && m[0] !== COMMANDS && m[1] !== MOD_W_CC
    const last = new Map(sent.filter(isSetting).map((m) => [ccKey(m), m[2]]))
    const notBack = [...last].filter(([k, v]) => values.get(k) !== v)
    const crcFrom = sent.findLastIndex(isSetting) + 1
    const crc = sent
      .slice(crcFrom)
      .filter(
        (m) => m[0] === COMMANDS && m[1] === MidiCommands.SEND_CRC32_CHUNK,
      )
    if (!last.size || notBack.length || crc.length !== 8)
      failures.push(
        `calibration wizard, ${how}: ${last.size} settings sent, ${notBack.length} left away from the editor's value ${JSON.stringify(notBack)}, ${crc.length} CRC chunks after the last`,
      )
  }
}

const errors = [
  ...b.exceptions,
  ...b.console.filter((c) => c.startsWith('error')),
]
if (errors.length) failures.push(`page errors: ${errors.join(' | ')}`)
assert.deepEqual(failures, [], failures.join('\n'))
console.log(
  'ok - module wire: a letter after a new receive channel goes out on it; a factory reset sends nothing a sync would not; Sine patch and Clean state put back what they sent, W and the CRC, when switched off or the Monitor is left; the calibration wizard puts back its settings and the CRC on Finish, Exit and leaving the Monitor; no page errors',
)
await b.close()
process.exit(0)
