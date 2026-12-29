/*
 * System's flashing paths in the built editor, against a simulated Uno + module behind a stubbed
 * Web Serial (scripts/fake-isp-chip.mjs, injected into the page) and a stubbed Web MIDI output.
 * Every control is clicked; each message on screen is checked against the chip's real final state.
 * SHOTS_DIR=dir keeps a screenshot per step (1400 and 390 px). npm run test:browser-flash
 */
import assert from 'node:assert/strict'
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { COMMANDS_CHANNEL, MidiCommands } from '../src/enums.ts'
import { BANK_LR, readBank } from '../src/flasher/bank.ts'
import {
  bootloaderFromHex,
  imageFromHex,
  withBootloader,
} from '../src/flasher/firmwareCatalog.ts'
import { flashLabel } from '../src/flasher/routes.ts'
import { encodeBankFile } from '../src/utils/bankFile.ts'
import * as BP from '../src/utils/bootProtocol.gen.ts'
import { encodeChannel } from '../src/utils/channelBytes.ts'
import * as EL from '../src/utils/eepromLayout.gen.ts'
import { parseIntelHex } from '../src/utils/ispFlasher.ts'
import { defaultBankIds, factoryLibrary } from '../src/utils/persist.ts'
import { STORAGE_KEY } from '../src/utils/storage.ts'
import { FW_MAIN_TARGET, startBrowser, until } from './browser-harness.mjs'
import { defaultAsks } from './catalog-expect.mjs'
import { FACTORY_JSON } from './factory-bank.mjs'
import { makeFakeUno, powerUp } from './fake-isp-chip.mjs'

const K = { ...BP, ...EL }
const pub = (f) =>
  readFileSync(new URL(`../public/firmware/${f}`, import.meta.url), 'utf8')
const manifest = JSON.parse(pub('manifest.json'))
const BOOT = bootloaderFromHex(pub(manifest.bootloader))
const UNO = Array.from(parseIntelHex(pub(manifest.uno)).mem)
const released = manifest.firmwares.filter((f) => !f.dev)
const OLD = withBootloader(imageFromHex(pub(released[1].file)), BOOT).mem
const SHOTS = process.env.SHOTS_DIR
if (SHOTS) mkdirSync(SHOTS, { recursive: true })

const b = await startBrowser({
  port: Number(process.env.BROWSER_TEST_PORT) || 4613,
})
const { js, cdp } = b
let passed = 0
const shots = []
const ok = (name) => {
  passed++
  console.log(`ok - ${name}`)
}
const shot = async (name) => {
  if (!SHOTS) return
  for (const w of [1400, 390]) {
    const f = join(
      SHOTS,
      `${String(shots.length + 1).padStart(2, '0')}-${name}-${w}.png`,
    )
    await b.screenshot(f, w)
    shots.push(f)
  }
}

// editor_reset.hex is firmware main's stream: the module here runs main
await cdp('Page.addScriptToEvaluateOnNewDocument', { source: FW_MAIN_TARGET })
await cdp('Page.addScriptToEvaluateOnNewDocument', {
  source: `(() => {
    const makeFakeUno = ${makeFakeUno.toString()}
    const K = ${JSON.stringify(K)}
    const UNO = new Uint8Array(${JSON.stringify(UNO)})
    window.__setRig = (o) => {
      const opts = { unoSketch: UNO, ...o }
      if (o.unoFlash === 'sketch') opts.unoFlash = UNO
      for (const k of ['flash', 'eeprom']) if (Array.isArray(o[k])) opts[k] = new Uint8Array(o[k])
      window.__rig = makeFakeUno(K, opts)
    }
    window.__setRig({ unoFlash: 'sketch' })
    const serial = { getPorts: async () => [window.__rig.port], requestPort: async () => window.__rig.port, addEventListener() {}, removeEventListener() {} }
    Object.defineProperty(navigator, 'serial', { value: serial, configurable: true })
    window.__sent = []
    const out = { id: 'out1', name: 'Fake Interface', state: 'connected', connection: 'open', type: 'output', send(d) { window.__sent.push(Array.from(d)) }, open: async () => out, close: async () => out, addEventListener() {}, removeEventListener() {} }
    const ma = { inputs: new Map(), outputs: new Map([['out1', out]]), sysexEnabled: true, onstatechange: null, addEventListener() {}, removeEventListener() {} }
    navigator.requestMIDIAccess = async () => ma
  })()`,
})

const center = (sel) =>
  js(
    `(async () => { const e = ${sel}; if (!e) return null; e.scrollIntoView({ block: 'center' }); await new Promise(requestAnimationFrame); const r = e.getBoundingClientRect(); if (!r.width) return null; const x = r.x + r.width / 2, y = r.y + r.height / 2; const t = document.elementFromPoint(x, y); return t && (e.contains(t) || t.contains(e)) ? [x, y] : null })()`,
  )
const click = async (sel) => {
  const at = await until(`${sel} on screen`, () => center(sel), 5000)
  for (const type of ['mouseMoved', 'mousePressed', 'mouseReleased'])
    await cdp('Input.dispatchMouseEvent', {
      type,
      x: at[0],
      y: at[1],
      button: 'left',
      clickCount: type === 'mouseMoved' ? 0 : 1,
    })
}
const button = (txt) =>
  `[...document.querySelectorAll('button')].find((b) => b.textContent.trim() === ${JSON.stringify(txt)})`
const path = (i) =>
  `document.querySelectorAll('[data-ui="flash-path"] label.path')[${i}]`
const radio = (txt) =>
  `[...document.querySelectorAll('label.choice')].find((l) => l.textContent.trim() === ${JSON.stringify(txt)})`
const status = () =>
  js(`document.querySelector('.flasher.firmware .status')?.textContent ?? ''`)
const done = (what, ms = 60000) =>
  until(
    what,
    async () => {
      const s = await status()
      return /✅|✕/.test(s) ? s : null
    },
    ms,
  )
const chip = async () => {
  const c = await js(
    `(() => { const r = window.__rig, c = r.chip; return { lfuse: c.lfuse, hfuse: c.hfuse, lock: c.lock, flash: Array.from(c.flash), eeprom: Array.from(c.eeprom), unoReady: r.uno.sketch.every((v, i) => r.uno.flash[i] === v), log: r.log.length } })()`,
  )
  return {
    ...c,
    flash: new Uint8Array(c.flash),
    eeprom: new Uint8Array(c.eeprom),
  }
}
const clockHz = makeFakeUno(K).clockHz
const boots = (c) =>
  powerUp(
    c,
    K,
    withBootloader(imageFromHex(pub(released[0].file)), BOOT).mem,
    clockHz,
  )
const u16 = (m, a) => m[a] | (m[a + 1] << 8)
const setRig = (o) => js(`window.__setRig(${JSON.stringify(o)})`)
const openSystem = async (hash = '') => {
  await cdp('Page.navigate', { url: `${b.origin}/system${hash}` })
  await until('the System sections', () =>
    js(`document.querySelectorAll('details.flasher').length || null`),
  )
  await js(
    `document.querySelectorAll('details.flasher:not([open]) > summary').forEach((s) => s.click())`,
  )
  await until('the MIDI output', () =>
    js(
      `[...document.querySelectorAll('.system-midi select option')].some((o) => o.value === 'out1') || null`,
    ),
  )
  await js(
    `(() => { const s = document.querySelector('.system-midi select'); Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, 'value').set.call(s, 'out1'); s.dispatchEvent(new Event('change', { bubbles: true })) })()`,
  )
}
const writeFixture = (file, sent) =>
  writeFileSync(
    file,
    `# the MIDI "Reset to factory" as the page sends it (${sent.length / 3} messages, ${sent.length} bytes)\n` +
      '# regenerate: RESET_FIXTURE_UPDATE=1 npm run test:browser-flash (cv2612_editor), then copy to cv2612_fw test/fixtures/\n' +
      `${sent.map((v) => v.toString(16).padStart(2, '0')).join('')}\n`,
  )
const userEeprom = () => {
  const e = Array.from({ length: 1024 }, (_, i) => (i * 7 + 3) & 0xff)
  e.splice(K.MAGIC_ADDRESS, 2, K.EEPROM_MAGIC & 0xff, K.EEPROM_MAGIC >> 8)
  e.splice(K.CAL_MAGIC_ADDRESS, 2, K.CAL_MAGIC & 0xff, K.CAL_MAGIC >> 8)
  return e
}
const calOf = (m) =>
  Array.from(m.slice(K.CALIBRATION_ADDRESS, K.CAL_MAGIC_ADDRESS + 2)).join()

try {
  // the two paths, public
  await openSystem()
  const titles = await js(
    `[...document.querySelectorAll('[data-ui="flash-path"] .path-title')].map((e) => e.textContent)`,
  )
  assert.deepEqual(titles, [
    'Module in use — update over MIDI',
    'New module or recovery — program over ICSP',
  ])
  assert.equal(
    await js(`${path(0)}.querySelector('input').checked`),
    true,
    'MIDI is the default path',
  )
  const primary = () =>
    js(
      `document.querySelector('.flasher.firmware .actions button.primary').textContent`,
    )
  assert.equal(
    await primary(),
    flashLabel('midi'),
    'the button names the MIDI route',
  )
  await shot('paths-midi')
  await click(path(1))
  assert.equal(
    await primary(),
    flashLabel('icsp'),
    'the button follows the route to ICSP',
  )
  await click(path(0))
  assert.equal(await primary(), flashLabel('midi'), 'and back to MIDI')
  await click(path(1))
  assert.equal(
    await js(`!!${radio('Keep everything')}?.querySelector('input').checked`),
    true,
    'Keep everything is the default',
  )
  assert.ok(await js(`!!${radio('Reset patches and settings to factory')}`))
  assert.ok(
    await js(
      `[...document.querySelectorAll('.flasher.firmware .info')].some((e) => e.textContent === 'Calibration is always kept. To change it, recalibrate (Calibrate rests).')`,
    ),
  )
  assert.equal(
    await js(`!!${radio('Include the MIDI bootloader')}`),
    false,
    'no bootloader option for users',
  )
  for (const t of [
    flashLabel('icsp'),
    'Read module',
    'Reset patches and settings only (no firmware)',
    'Load the programmer sketch onto the Uno',
  ])
    assert.ok(await js(`!!${button(t)}`), `the ICSP path shows ${t}`)
  assert.ok(
    await js(`!!document.querySelector('.flasher.calibration')`),
    'Calibrate rests is public',
  )
  assert.ok(
    await js(`!!document.querySelector('.flasher.factory-reset')`),
    'Reset to factory (MIDI) is public',
  )
  await shot('paths-icsp')
  ok(
    'System: two paths, MIDI by default, the button named after its route; ICSP shows the two memory options, the calibration line and its tools; no bootloader option',
  )

  // public page, unknown module: the default stable asks first only if a newer-layout beta is offered too
  const ack = `document.querySelector('[data-ui="flash-downgrade"] input[type=checkbox]')`
  const asks = defaultAsks('icsp')
  assert.equal(
    await js(`!!${ack}`),
    asks,
    asks
      ? 'the stable asks before it may reset the memory'
      : 'the stable asks to reset with no newer layout offered',
  )
  if (asks) await click(ack)
  // a Uno without the programmer sketch: refused, nothing touched; then loaded from the page
  await setRig({ unoFlash: null })
  await click(button(flashLabel('icsp')))
  let s = await done('the refusal')
  let c = await chip()
  assert.match(s, /✕.*Nothing on the module changed\./)
  assert.ok(
    c.flash.every((v) => v === 0xff) && c.lfuse === K.BOARD_LFUSE_BLANK,
    'nothing written',
  )
  await shot('uno-blank-refused')
  await click(button('Load the programmer sketch onto the Uno'))
  s = await done('the sketch load')
  assert.match(s, /✅ Programmer sketch loaded/)
  assert.ok((await chip()).unoReady, 'the Uno runs the programmer sketch')
  await shot('uno-sketch-loaded')
  ok(
    'blank Uno: Flash is refused with "Nothing on the module changed"; Load the programmer sketch makes it a programmer',
  )

  // a virgin module: read, flash (keep), read again
  await click(button('Read module'))
  await done('the read')
  let rep = await js(
    `Object.fromEntries([...document.querySelectorAll('[data-ui="module-report"] dt')].map((d) => [d.textContent, d.nextElementSibling.textContent]))`,
  )
  assert.match(rep.Clock, /not the crystal/)
  assert.match(rep.Firmware, /^none/)
  assert.match(rep.Calibration, /^none/)
  assert.match(rep['Brown-out reset'], /^off \(efuse 0xf7\)/)
  await shot('read-virgin')
  await click(button(flashLabel('icsp')))
  s = await done('the virgin flash', 120000)
  c = await chip()
  assert.match(
    s,
    /✅ Firmware flashed over ICSP.*no calibration yet: run Calibrate rests/,
  )
  assert.equal(boots(c), 'app', 'the module runs the new firmware')
  assert.equal(
    await js(`!!document.querySelector('[data-ui="module-report"]')`),
    false,
    'a report read before the flash is not left on screen after it',
  )
  await shot('flash-virgin')
  const fwTarget = () =>
    js(
      `(() => { const r = document.querySelector('[data-ui="fw-target"]'); return { v: r.querySelector('select').value, info: r.querySelector('.info').textContent } })()`,
    )
  let target = await fwTarget()
  assert.equal(
    target.v,
    released[0].version,
    'the editor speaks to what it flashed',
  )
  assert.match(target.info, /last flashed from this browser/)
  await click(button('Read module'))
  await done('the second read')
  target = await fwTarget()
  assert.equal(
    target.v,
    released[0].version,
    'the editor speaks to what it read',
  )
  assert.match(target.info, /read from the module over ICSP/)
  rep = await js(
    `Object.fromEntries([...document.querySelectorAll('[data-ui="module-report"] dt')].map((d) => [d.textContent, d.nextElementSibling.textContent]))`,
  )
  assert.match(rep.Clock, /16 MHz/)
  assert.equal(rep.Firmware, released[0].version)
  assert.match(rep['MIDI bootloader'], /^v\d+$/)
  assert.equal(
    rep['Brown-out reset'],
    `at ${BP.BOARD_BOD_MV / 1000} V (efuse 0x${BP.BOARD_EFUSE.toString(16)})`,
  )
  await shot('read-flashed')
  ok(
    `virgin module: Read shows 1 MHz/no firmware/no calibration; Flash -> runs ${released[0].version}, page asks for Calibrate rests, Module firmware follows the flash; Read agrees`,
  )

  // a module in use, both memory options and the reset-only button
  for (const [label, wantText, magicKept] of [
    ['Keep everything', /patches and settings kept, calibration kept/, true],
    [
      'Reset patches and settings to factory',
      /patches and settings reset to factory, calibration kept/,
      false,
    ],
  ]) {
    const before = userEeprom()
    await setRig({
      unoFlash: 'sketch',
      lfuse: 0xff,
      hfuse: 0xdc,
      lock: 0xef,
      flash: Array.from(OLD),
      eeprom: before,
    })
    await click(radio(label))
    await click(button(flashLabel('icsp')))
    s = await done(label, 120000)
    c = await chip()
    assert.match(s, wantText)
    assert.doesNotMatch(s, /no calibration yet/)
    assert.equal(boots(c), 'app')
    assert.equal(calOf(c.eeprom), calOf(before), `${label}: calibration bytes`)
    assert.equal(
      u16(c.eeprom, K.MAGIC_ADDRESS) === K.EEPROM_MAGIC,
      magicKept,
      `${label}: magic`,
    )
    await shot(label.startsWith('Keep') ? 'flash-keep' : 'flash-reset')
  }
  await setRig({
    unoFlash: 'sketch',
    lfuse: 0xff,
    hfuse: 0xdc,
    flash: Array.from(OLD),
    eeprom: userEeprom(),
  })
  await click(button('Reset patches and settings only (no firmware)'))
  s = await done('the reset-only')
  c = await chip()
  assert.match(s, /✅ Patches and settings reset.*Calibration kept/)
  assert.equal(u16(c.eeprom, K.MAGIC_ADDRESS), 0xffff)
  assert.equal(calOf(c.eeprom), calOf(userEeprom()))
  assert.deepEqual(
    Array.from(c.flash),
    Array.from(OLD),
    'reset-only leaves the firmware',
  )
  await shot('reset-only')
  ok(
    'module in use: Keep everything / Reset to factory / Reset only each say what the chip shows; calibration bytes identical',
  )

  // a bank file loaded in Instrument bank is the bank the ICSP flash writes
  {
    const lib = factoryLibrary(FACTORY_JSON)
    const positions = defaultBankIds(lib)
      .slice(0, 9)
      .reverse()
      .map((id, i) => ({
        name: `Loaded ${i + 1}`,
        instrument: {
          ...lib[id].instrument,
          fb: (lib[id].instrument.fb + 1) % 8,
        },
      }))
    const path = join(
      mkdtempSync(join(tmpdir(), 'cv2612-bank-')),
      'icsp bank.json',
    )
    writeFileSync(path, JSON.stringify(encodeBankFile('ICSP set', positions)))
    await cdp('Page.setInterceptFileChooserDialog', { enabled: true })
    const chooser = b.next('Page.fileChooserOpened')
    await click(
      `[...document.querySelectorAll('.bank .actions button')].find((b) => b.textContent === 'Load bank…')`,
    )
    const { backendNodeId } = await chooser
    await cdp('DOM.setFileInputFiles', { backendNodeId, files: [path] })
    const line =
      'your bank · icsp bank.json · 9 positions · 9 changed from factory'
    await until('the loaded bank on the Bank line', () =>
      js(
        `[...document.querySelectorAll('.flasher .grid .label')].find((l) => l.textContent === 'Bank').nextElementSibling.textContent === ${JSON.stringify(line)} || null`,
      ),
    )
    await shot('bank-file-loaded')
    await setRig({ unoFlash: 'sketch' })
    await click(radio('Keep everything'))
    await click(button(flashLabel('icsp')))
    s = await done('the flash with the loaded bank', 120000)
    assert.match(s, /✅ Firmware flashed over ICSP/)
    const hex = (x) => Buffer.from(x).toString('hex')
    assert.deepEqual(
      readBank((await chip()).flash).map(hex),
      positions.map((p) => hex(encodeChannel(p.instrument, BANK_LR))),
      'the chip holds the loaded file, position by position',
    )
    ok(
      `Load bank… in Instrument bank: the Bank line reads "${line}" and the ICSP flash writes those 9 positions into the chip`,
    )
  }

  // unplugged mid-flash: in the app pages -> blue; in the bootloader -> ICSP again
  for (const [where, at, text, state] of [
    ['an app page', 40, /powers up blue/, 'blue'],
    [
      'a bootloader page',
      3,
      /no working firmware now: flash again here/,
      'dead',
    ],
  ]) {
    await setRig({ unoFlash: 'sketch', fault: { kind: 'unplug', at } })
    await click(button(flashLabel('icsp')))
    s = await done(`unplug at ${where}`, 120000)
    c = await chip()
    assert.match(s, /✕/)
    assert.match(s, text, `unplugged at ${where}: "${s}"`)
    assert.ok(
      boots(c).startsWith(state),
      `unplugged at ${where}: the page says ${text}, the module would ${boots(c)}`,
    )
    await shot(`unplug-${state}`)
  }
  ok(
    'unplug mid-flash: in the app -> "powers up blue" and it does; in the bootloader -> "flash again here" and nothing runs',
  )

  // leaving System mid-flash: the flash goes on and the page reports it on return
  await setRig({ unoFlash: 'sketch' })
  await click(button(flashLabel('icsp')))
  await until(
    'the flash running',
    async () => /Flashing over ICSP/.test(await status()) || null,
  )
  await js(
    `[...document.querySelectorAll('.app-header a[data-view]')].find((a) => a.textContent.trim() === 'Editor').click()`,
  )
  await js(`new Promise((r) => setTimeout(r, 1500))`)
  await js(
    `[...document.querySelectorAll('.app-header a[data-view]')].find((a) => a.textContent.trim() === 'System').click()`,
  )
  s = await done('the flash after the tab switch', 120000)
  assert.match(s, /✅ Firmware flashed/)
  assert.equal(boots(await chip()), 'app')
  ok('switching to Editor mid-flash: the flash finishes and System reports it')

  // admin: the bootloader option, and its warning
  await openSystem('#admin')
  await click(path(1))
  await click(radio('Include the MIDI bootloader'))
  assert.ok(
    await js(
      `[...document.querySelectorAll('.flasher.firmware .warn')].some((e) => /only be updated over ICSP/.test(e.textContent))`,
    ),
  )
  await shot('admin-no-bootloader')
  ok(
    '#admin: the bootloader option shows; unticked, it warns that only ICSP updates it',
  )

  // Calibrate rests and Reset to factory, over MIDI
  await openSystem()
  await js('window.__sent = []')
  await click(`document.querySelector('.flasher.calibration label.choice')`)
  await click(button('Calibrate rests'))
  const cal = await until('the capture command', () =>
    js(
      `window.__sent.find((m) => m[0] === (0xb0 | ${COMMANDS_CHANNEL})) || null`,
    ),
  )
  assert.equal(cal[1], MidiCommands.SET_CALIBRATION_STEP)
  await js('window.__sent = []')
  assert.equal(
    await js(`${button('Reset to factory')}.disabled`),
    true,
    'needs the box ticked',
  )
  await click(`document.querySelector('.flasher.factory-reset label.choice')`)
  // the module flashed above runs a release; the fixture is firmware main's stream
  await js(
    `(() => { const k = ${JSON.stringify(STORAGE_KEY.fwTarget)}, v = '{"v":1,"version":"main","from":"pick"}'; localStorage.setItem(k, v); dispatchEvent(new StorageEvent('storage', { key: k, newValue: v })) })()`,
  )
  await click(button('Reset to factory'))
  // the editor_reset.hex fixture IS this capture: cv2612_fw test/test_editor_reset.cpp replays it
  const fixture = new URL('./fixtures/editor_reset.hex', import.meta.url)
  await until(
    'the save and the CRC sent',
    () =>
      js(
        `window.__sent.filter((m) => m[0] === ${0xb0 | COMMANDS_CHANNEL} && m[1] === ${MidiCommands.SAVE_STATE}).length === 1 && window.__sent.at(-1)?.[1] === ${MidiCommands.SEND_CRC32_CHUNK} || null`,
      ),
    60000,
  )
  await js(`new Promise((r) => setTimeout(r, 500))`)
  const sent = await js('window.__sent.flat()')
  if (process.env.RESET_FIXTURE_UPDATE) writeFixture(fixture, sent)
  const want = readFileSync(fixture, 'utf8')
    .split('\n')
    .filter((l) => !l.startsWith('#'))
    .join('')
    .match(/../g)
    .map((h) => parseInt(h, 16))
  assert.deepEqual(
    sent,
    want,
    'the page must send scripts/fixtures/editor_reset.hex byte for byte (the stream the firmware test replays)',
  )
  await shot('factory-reset-midi')
  ok(
    `Calibrate rests sends the capture; Reset to factory sends the ${want.length / 3} messages the firmware test replays, byte for byte`,
  )

  assert.deepEqual(b.exceptions, [], 'no exception in the page')
  // index.html declares no icon, so Chrome asks for /favicon.ico on every page (not this test's subject)
  const failed = b.requests.filter((r) => !/^[23]/.test(r))
  const favicon = failed.filter((r) => r === '404 /favicon.ico')
  if (favicon.length)
    console.log(`ignored: ${favicon.length} x 404 /favicon.ico`)
  assert.deepEqual(
    failed.filter((r) => !favicon.includes(r)),
    [],
    'every request answered',
  )
  console.log(
    `console: ${b.console.length} lines, ${b.console.filter((l) => l.startsWith('error')).length} errors; requests: ${b.requests.length}`,
  )
  if (SHOTS) console.log(`screenshots: ${shots.length} in ${SHOTS}`)
  console.log(`\n${passed} passed`)
} finally {
  await b.close()
}
