// What reaches the module: a letter after a new receive channel, a factory reset, the Monitor's held stimuli.
import assert from 'node:assert/strict'
import { MidiChannelEnum } from '../src/utils/fwEnums.gen.ts'
import { MOD_W_CC, SCENE_W_CC } from '../src/utils/morphScenes.gen.ts'
import { STORAGE_KEY } from '../src/utils/storage.ts'
import { buildStateMessages } from '../src/utils/syncMessages.ts'
import { sleep, startBrowser, until } from './browser-harness.mjs'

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
  })()`,
})
await cdp('Page.navigate', { url: `${b.origin}/#admin` })
await until(
  'the editor',
  () =>
    js(
      `!!document.querySelector('nav.midi select.out') && !document.querySelector('.tab-notice')`,
    ),
  30000,
)

const wire = () => js('window.__all')
// until nothing more goes out: the CC queue is paced
const drained = async (from) => {
  let last = -1
  await until(
    'the wire drained',
    async () => {
      await sleep(600)
      const n = (await wire()).length
      const still = n === last
      last = n
      return still || null
    },
    60000,
  )
  return (await wire()).slice(from)
}
const tab = (name) =>
  js(
    `[...document.querySelectorAll('nav.view-tabs a')].find((a) => a.textContent.trim() === ${JSON.stringify(name)}).click()`,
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

await js(
  `(() => { const s = document.querySelector('nav.midi select.out'); Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, 'value').set.call(s, 'fout'); s.dispatchEvent(new Event('change', { bubbles: true })) })()`,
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
  await js(
    `(() => { const s = ${rcSelect}; Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, 'value').set.call(s, '${rc}'); s.dispatchEvent(new Event('change', { bubbles: true })) })()`,
  )
  await drained(0)
  const sid = await js(
    `[...document.querySelectorAll('.instruments-matrix td.scene button')].indexOf(${sounding})`,
  )
  const from = (await wire()).length
  await js(`${sounding}.click()`)
  const sent = await drained(from)
  const want = [0xb0 | ch, MOD_W_CC, SCENE_W_CC[sid]]
  if (JSON.stringify(sent) !== JSON.stringify([want]))
    failures.push(
      `receive channel ${rc}, then letter ${'ABCD'[sid]}: sent ${JSON.stringify(sent)}, want ${JSON.stringify([want])}`,
    )
}

// a factory reset sends only what a full sync of the state it leaves would send, and commands
{
  await tab('System')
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
  const sent = await drained(from)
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
  await js(
    `(() => { const s = ${pmSelect}; Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, 'value').set.call(s, '3'); s.dispatchEvent(new Event('change', { bubbles: true })) })()`,
  )
  await drained(0)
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
    const on = await drained(from)
    await off(name)
    const back = await drained(from + on.length)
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

const errors = [
  ...b.exceptions,
  ...b.console.filter((c) => c.startsWith('error')),
]
if (errors.length) failures.push(`page errors: ${errors.join(' | ')}`)
assert.deepEqual(failures, [], failures.join('\n'))
console.log(
  'ok - module wire: a letter after a new receive channel goes out on it; a factory reset sends nothing a sync would not; Sine patch and Clean state put back what they sent, W and the CRC, when switched off or the Monitor is left; no page errors',
)
process.exit(0)
