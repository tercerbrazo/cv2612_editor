// Binding presets in Chrome: apply a kit, then a one-axis block; read the wire, bind counts, saved state.
// Expected values are the design table's, by hand. SHOTS_DIR=dir keeps the Module panel after each.
import assert from 'node:assert/strict'
import { mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { MORPH_PRESETS } from '../src/utils/morphOptions.gen.ts'
import { PRESET_ARIA } from '../src/utils/morphOptions.ts'
import { STORAGE_KEY } from '../src/utils/storage.ts'
import { drainWire, sleep, startBrowser, until } from './browser-harness.mjs'

const b = await startBrowser({
  port: Number(process.env.BROWSER_TEST_PORT) || 4624,
})
const { js, cdp } = b
await cdp('Page.addScriptToEvaluateOnNewDocument', {
  source: `(() => {
    window.__all = []
    const out = { id: 'fout', name: 'Wire Out', state: 'connected', connection: 'open', type: 'output', send(d) { window.__all.push(Array.from(d)) }, open: async () => out, close: async () => out, addEventListener() {}, removeEventListener() {} }
    const ma = { inputs: new Map(), outputs: new Map([['fout', out]]), sysexEnabled: true, onstatechange: null, addEventListener() {}, removeEventListener() {} }
    navigator.requestMIDIAccess = async () => ma
  })()`,
})
await cdp('Page.navigate', { url: b.origin })
await until(
  'the editor',
  () =>
    js(
      `!!document.querySelector('nav.midi select.out') && !!document.querySelector('.modulation .preset select') && !document.querySelector('.tab-notice')`,
    ),
  30000,
)
// the option exists only once Web MIDI has answered: set until it sticks
await until('the output picked', () =>
  js(
    `(() => { const s = document.querySelector('nav.midi select.out'); if (s.value === 'fout') return true; Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, 'value').set.call(s, 'fout'); s.dispatchEvent(new Event('change', { bubbles: true })); return null })()`,
  ),
)

const wire = () => js('window.__all')
const drained = async (from, what) => {
  await drainWire(js, 'window.__all.length', {
    what,
    sends: from !== null,
    from: from ?? 0,
  })
  return (await wire()).slice(from ?? 0)
}
const saved = async () => {
  await sleep(1200)
  const s = JSON.parse(
    await js(`localStorage.getItem(${JSON.stringify(STORAGE_KEY.lastState)})`),
  )
  return {
    bindings: s.bindings,
    modes: [s.settings.mmx, s.settings.mmy, s.settings.mmz],
  }
}
const counts = () =>
  js(
    `['x','y','z'].map((a) => document.querySelector('.axis.' + a + ' a.bind').textContent)`,
  )
const apply = async (name) => {
  const ok = await js(`(() => {
    const s = document.querySelector('.modulation .preset select')
    const o = [...s.options].find((o) => o.textContent === ${JSON.stringify(name)})
    if (!o) return false
    Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, 'value').set.call(s, o.value)
    s.dispatchEvent(new Event('change', { bubbles: true }))
    return true
  })()`)
  assert.ok(ok, `the preset menu offers ${name}`)
  await sleep(200)
  const from = (await drained(null, `before ${name}`)).length
  await js(`document.querySelector('.modulation .preset button.apply').click()`)
  return drained(from, name)
}

const SHOTS = process.env.SHOTS_DIR
if (SHOTS) mkdirSync(SHOTS, { recursive: true })
const shot = async (name) => {
  if (!SHOTS) return
  const r = JSON.parse(
    await js(
      `JSON.stringify(document.querySelector('section.panel.module').getBoundingClientRect())`,
    ),
  )
  const { data } = await cdp('Page.captureScreenshot', {
    format: 'png',
    clip: { x: r.x, y: r.y, width: r.width, height: r.height, scale: 1 },
  })
  writeFileSync(join(SHOTS, `${name}.png`), Buffer.from(data, 'base64'))
}

const CMD = 0xbf
const SET = 0xbe
const BIND = { x: 101, y: 102, z: 103 }
const CLEAR = 112
const failures = []
const check = (what, got, want) => {
  try {
    assert.deepEqual(got, want)
  } catch {
    failures.push(
      `${what}: got ${JSON.stringify(got)}, want ${JSON.stringify(want)}`,
    )
  }
}

const options = await js(
  `[...document.querySelectorAll('.modulation .preset option')].map((o) => o.textContent)`,
)
check('the menu', options, [
  'Plaits FM',
  'Performer',
  'Double morph',
  'Chords',
  'Carrier mix',
  'Modulator ratio',
  'Growl',
])
const tip = await js(
  `document.querySelector('.modulation .preset button.apply').title`,
)
if (!/SAVE STATE/.test(tip))
  failures.push(`the apply tooltip does not say SAVE STATE keeps it: ${tip}`)

// Performer from a fresh editor: no bindings, every axis in PATCH+CV
const PERF = {
  x: [11, 21],
  y: [0, 5],
  z: [7, 17, 27, 37, 9, 19, 29, 39, 10, 20, 30, 40],
}
{
  const sent = await apply('Performer')
  check('Performer on the wire', sent, [
    [CMD, CLEAR, 127],
    ...Object.entries(PERF).flatMap(([a, l]) =>
      l.map((bi) => [CMD, BIND[a], 64 + bi]),
    ),
    [SET, 30, 0],
    [SET, 31, 0],
    [SET, 32, 0],
  ])
  await shot('performer')
  check('Performer bind counts', await counts(), [
    'bind · 2',
    'bind · 2',
    'bind · 12',
  ])
  check('Performer saved', await saved(), {
    bindings: [PERF.x, PERF.y, PERF.z],
    modes: [0, 0, 0],
  })
}

// Growl on top: Z lets go of its 12, Y gives up the LFO, Z takes LFO + AMS; Z is already OVERRIDE
{
  const sent = await apply('Growl')
  check('Growl on the wire', sent, [
    ...PERF.z.map((bi) => [CMD, BIND.z, bi]),
    [CMD, BIND.y, 0],
    [CMD, BIND.z, 64],
    [CMD, BIND.z, 68],
  ])
  await shot('growl')
  check('Growl bind counts', await counts(), [
    'bind · 2',
    'bind · 1',
    'bind · 2',
  ])
  check('Growl saved', await saved(), {
    bindings: [PERF.x, [5], [0, 4]],
    modes: [0, 0, 0],
  })
}

// morph config and binding presets share the settings: neither may overwrite the other
{
  const pickMorph = (id) =>
    js(`(() => {
      const s = document.querySelector('select[aria-label=${JSON.stringify(PRESET_ARIA)}]')
      if (!s) return false
      Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, 'value').set.call(s, ${JSON.stringify(id)})
      s.dispatchEvent(new Event('change', { bubbles: true }))
      return true
    })()`)
  const mopt = async () =>
    JSON.parse(
      await js(
        `localStorage.getItem(${JSON.stringify(STORAGE_KEY.lastState)})`,
      ),
    ).settings.mopt
  const scenes = MORPH_PRESETS.find((p) => p.id === 'scenes-jump')
  assert.ok(await pickMorph(scenes.id), 'the morph preset menu is on the page')
  await drained(null, 'morph preset')
  check('morph preset saved before a kit', await mopt(), scenes.code)
  await apply('Plaits FM')
  check('a kit keeps the morph preset', await mopt(), scenes.code)
  const kit = await saved()
  assert.ok(await pickMorph('sweep'), 'the morph preset menu is on the page')
  await drained(null, 'morph preset back')
  check('the morph preset leaves the kit alone', await saved(), kit)
  check('morph preset changed back', await mopt(), 0)
}

const errors = [
  ...b.exceptions,
  ...b.console.filter((c) => c.startsWith('error')),
]
if (errors.length) failures.push(`page errors: ${errors.join(' | ')}`)
assert.deepEqual(failures, [], failures.join('\n'))
console.log(
  'ok - binding presets: the menu lists the seven; Performer clears, binds and sets the three modes on the wire and in the editor; Growl replaces only Z and takes the LFO off Y; a kit keeps the morph preset and a morph preset keeps the kit; no page errors',
)
await b.close()
process.exit(0)
