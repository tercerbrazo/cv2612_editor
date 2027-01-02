// The production build in a real Chrome: tooltips, the instrument ▶, its blink, and saved-state rescue.
// Needs Chrome or Chromium (CHROME=/path overrides the lookup); without one it fails, never skips.
import assert from 'node:assert/strict'
import { execFileSync, spawn } from 'node:child_process'
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  openSync,
  readdirSync,
  readFileSync,
  renameSync,
  rmSync,
  writeFileSync,
} from 'node:fs'
import { tmpdir } from 'node:os'
import { basename, join, relative } from 'node:path'
import { pathToFileURL } from 'node:url'
import * as zip from '@zip.js/zip.js'
import { PREVIEW_PHRASE_S } from '../src/audio/opn2Core.ts'
import { momentaryMax, TARGET_LUFS } from '../src/audio/ym2612.js'
import { modelHz, TEST_NOTES } from '../src/diagnostics/tuning.ts'
import { COMMANDS_CHANNEL, MidiChannelEnum } from '../src/enums.ts'
import { BANK_LR, readBank, withUserBank } from '../src/flasher/bank.ts'
import {
  imageFromHex,
  parseCatalog,
  publicFirmwares,
  versionKey,
} from '../src/flasher/firmwareCatalog.ts'
import { flashLabel } from '../src/flasher/routes.ts'
import { CAPTURE_RESTS_VALUE } from '../src/monitor/calibration.ts'
import { CELL_DRAG, TITLE } from '../src/section-actions.ts'
import { SEND_SYNC } from '../src/send-cut.ts'
import { USE_THIS_TAB } from '../src/tab-owner.ts'
import { THEME } from '../src/theme.gen.ts'
import { MANUAL_FILE } from '../src/use-hash-view.ts'
import { readBankFile } from '../src/utils/bankFile.ts'
import { BANK_MAGIC, BOOT_START } from '../src/utils/bootProtocol.gen.ts'
import {
  BROWSER_TABS,
  CATEGORIES,
  USER_CATEGORY,
  YOUR_INSTRUMENTS,
} from '../src/utils/categories.ts'
import { encodeChannel } from '../src/utils/channelBytes.ts'
import { followMessage, releaseMessage } from '../src/utils/follow.ts'
import {
  EVENT_INSTRUMENT,
  EVENT_MODE,
  EVENT_NOTE_OFF,
  EVENT_NOTE_ON,
  EVENT_RESTORE,
  EVENT_SLOT_SHIFT,
} from '../src/utils/fwProtocol.gen.ts'
import { changelogUrl, DEFAULT_LANG } from '../src/utils/lang.ts'
import { MidiCommands } from '../src/utils/midiCommands.gen.ts'
import { MOD_W_CC, SCENE_W_CC } from '../src/utils/morphScenes.gen.ts'
import { NAME_MAX } from '../src/utils/names.ts'
import { CHANGELOG_FILE } from '../src/utils/pages.ts'
import { getParamMidiCc } from '../src/utils/paramsHelpers.ts'
import { PATCH_FILE_KIND } from '../src/utils/patchFile.ts'
import {
  CURRENT_VERSION as CURRENT,
  defaultBankIds,
  factoryCategories,
  factoryLibrary,
  INIT_INSTRUMENT_ID,
} from '../src/utils/persist.ts'
import { CONCERT_MUL } from '../src/utils/pitchModel.ts'
import {
  PEDAL_CC,
  PEDAL_DOWN_MIN,
  PLAY_MODE_NAMES,
} from '../src/utils/playModes.gen.ts'
import { readDmp } from '../src/utils/readDmp.ts'
import { readInstrumentFile } from '../src/utils/readInstrumentFile.ts'
import {
  encodeRecallClip,
  instrumentRecallMessages,
  patchRecallMessages,
} from '../src/utils/recallClip.ts'
import {
  encodeInstrumentLink,
  encodePatchLink,
  encodeSceneLink,
  instrumentLinkFromUrl,
  instrumentLinkUrl,
  patchLinkFromUrl,
  patchLinkUrl,
  sceneLinkFromUrl,
  sceneLinkUrl,
} from '../src/utils/shareLink.ts'
import { panelOpenKey, STORAGE_KEY } from '../src/utils/storage.ts'
import { buildStateMessages, paramMessage } from '../src/utils/syncMessages.ts'
import { VERSION } from '../src/utils/version.gen.ts'
import { writeDmp } from '../src/utils/writeDmp.ts'
import {
  clickThrough,
  drainWire,
  FW_MAIN_TARGET,
  SPANISH_BROWSER,
  selectOption,
  servesBuild,
} from './browser-harness.mjs'
import { defaultAsks, publicOffer, shippedCatalog } from './catalog-expect.mjs'
import { FACTORY_JSON, FACTORY_SOUNDS } from './factory-bank.mjs'
import {
  randomFurnace,
  rng,
  writeDmpFile,
  writeFuiNew,
  writeFuiOld,
  writeTfi,
  writeVgi,
} from './furnace-oracle.mjs'
import { SAMPLE_FILES } from './instrument-fixtures.mjs'
import { MANUAL_DIR, manualSources } from './manual-sources.mjs'
import { coverageFile } from './suites.mjs'
import { syxToFlash } from './syx-decode.mjs'
import {
  ascii,
  firmwareFrames,
  keyPayload,
  frame as telemetryFrame,
} from './telemetry-frames.mjs'
import { readTheme } from './theme.mjs'
import {
  ALLOW,
  auditPage,
  CONTROL_H,
  FONT_SCALE,
  OVERLAYS,
  recountPage,
} from './ui-audit.mjs'

// Init is a sine on the note: every operator at the module's concert MUL
const INIT_OP = new RegExp(`^×${CONCERT_MUL} 0 0 `)
// BROWSER_TEST_PORT: run beside another checkout's test
const PORT = Number(process.env.BROWSER_TEST_PORT) || 4612
const ORIGIN = `http://127.0.0.1:${PORT}`
// storage keys as JS literals, for the page-side snippets
const SK = {
  lastState: JSON.stringify(STORAGE_KEY.lastState),
  unreadable: JSON.stringify(STORAGE_KEY.lastStateUnreadable),
  unreadableMore: JSON.stringify(STORAGE_KEY.lastStateUnreadableMore),
  bankPanel: JSON.stringify(panelOpenKey('bank')),
}
const TWO_SAVES_KEPT = /^2 saved editor states could not be loaded here/
const fixtureV15 = readFileSync(
  new URL('./fixtures/state-v15.json', import.meta.url),
  'utf8',
)

function findChrome() {
  if (process.env.CHROME) return process.env.CHROME
  for (const name of [
    'google-chrome',
    'google-chrome-stable',
    'chromium',
    'chromium-browser',
  ]) {
    try {
      return execFileSync('which', [name], { encoding: 'utf8' }).trim()
    } catch {}
  }
  throw new Error(
    'test-browser: no Chrome/Chromium on PATH; set CHROME=/path/to/chrome',
  )
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms))
async function until(what, fn, ms = 10000) {
  const end = Date.now() + ms
  for (;;) {
    const v = await fn().catch(() => undefined)
    if (v) return v
    if (Date.now() > end) throw new Error(`timed out waiting for ${what}`)
    await sleep(100)
  }
}

// the text once it matches, else the last one read: an earlier notice must not stand in for it
async function untilText(what, read, re) {
  let last = null
  return until(what, async () => {
    last = await read()
    return last !== null && re.test(last) ? last : null
  }).catch(() => last ?? 'no notice')
}

// waits for the NEW document: a check alone can pass on the old one while the reload is in flight
async function reloaded(trigger, what, check) {
  await js(`window.beforeReload = true`)
  await trigger()
  return until(what, () => js(`(!window.beforeReload && (${check})) || null`))
}

const work = mkdtempSync(join(tmpdir(), 'cv2612-browser-'))
// BROWSER_COVERAGE=DIR: the page's V8 coverage, mapped by scripts/coverage.mjs browser DIR
const COVERAGE_DIR = process.env.BROWSER_COVERAGE
const outDir = join(work, 'dist')
const procs = []
// each child leads its own process group, so its own children (Chrome's renderers) die with it.
// Its output goes to a log that a failed wait prints: a child that never comes up says why.
const start = (name, cmd, args) => {
  const log = join(work, `${name}.log`)
  const child = spawn(cmd, args, {
    stdio: ['ignore', openSync(log, 'w'), openSync(log, 'a')],
    detached: true,
  })
  procs.push(child)
  const report = (why) =>
    new Error(
      `${name} ${why}; its last output:\n${readFileSync(log, 'utf8').split('\n').slice(-20).join('\n')}`,
    )
  return async (what, fn, ms) => {
    const v = await until(
      what,
      async () =>
        child.exitCode !== null || child.signalCode ? 'exited' : fn(),
      ms,
    ).catch((e) => {
      throw report(e.message)
    })
    if (v === 'exited')
      throw report(
        `exited (${child.exitCode ?? child.signalCode}) before ${what}`,
      )
    return v
  }
}
const cleanup = () => {
  for (const p of procs)
    try {
      process.kill(-p.pid, 'SIGKILL')
    } catch {}
  rmSync(work, { recursive: true, force: true })
}
process.on('exit', cleanup)
for (const sig of ['SIGINT', 'SIGTERM']) process.on(sig, () => process.exit(1))

const VITE = new URL('../node_modules/vite/bin/vite.js', import.meta.url)
  .pathname
execFileSync(
  process.execPath,
  [
    VITE,
    'build',
    '--outDir',
    outDir,
    '--logLevel',
    'error',
    ...(COVERAGE_DIR ? ['--sourcemap'] : []),
  ],
  { stdio: 'inherit' },
)
const vite = start('vite preview', process.execPath, [
  VITE,
  'preview',
  '--outDir',
  outDir,
  '--port',
  String(PORT),
  '--strictPort',
  '--host',
  '127.0.0.1',
])
await vite('vite preview', servesBuild(outDir, ORIGIN))

const profile = join(work, 'profile')
const chrome = start('chrome', findChrome(), [
  '--headless=new',
  '--remote-debugging-port=0',
  `--user-data-dir=${profile}`,
  '--no-first-run',
  '--autoplay-policy=no-user-gesture-required',
  // the ▶ and MIDI In checks play real audio; keep it off the speakers
  '--mute-audio',
  '--window-size=1500,900',
  ...SPANISH_BROWSER,
  'about:blank',
])
const portFile = join(profile, 'DevToolsActivePort')
// a cold CI runner has taken over 10 s to open the port
await chrome(
  'Chrome DevTools port',
  async () =>
    existsSync(portFile) && readFileSync(portFile, 'utf8').includes('\n'),
  30000,
)
const devPort = readFileSync(portFile, 'utf8').split('\n')[0]
const target = await chrome('a page target', () =>
  fetch(`http://127.0.0.1:${devPort}/json/list`)
    .then((r) => r.json())
    .then((l) => l.find((t) => t.type === 'page')),
)

const ws = new WebSocket(target.webSocketDebuggerUrl)
await new Promise((r, j) => {
  ws.onopen = r
  ws.onerror = j
})
let nextId = 1
const pending = new Map()
const errors = []
// coverage's about:blank stop runs the injected stubs too, outside a secure context
let detour = false
let detourErrors = 0
const leavePrompts = []
ws.onmessage = (m) => {
  const msg = JSON.parse(m.data)
  if (msg.id && pending.has(msg.id)) {
    const { resolve, reject } = pending.get(msg.id)
    pending.delete(msg.id)
    msg.error ? reject(new Error(msg.error.message)) : resolve(msg.result)
  } else if (msg.method === 'Debugger.paused' && COVERAGE_DIR) {
    // the beforeunload breakpoint below: the leaving page's counts, before it goes; a
    // dispatched (untrusted) one only probes the prompt, and pausing on each poll starves the page
    cdpSend('Debugger.evaluateOnCallFrame', {
      callFrameId: msg.params.callFrames[0].callFrameId,
      expression: 'window.event?.isTrusted !== false',
      returnByValue: true,
    })
      .then(
        (r) => r.result.value,
        () => true,
      )
      .then((trusted) => trusted && takeCoverage())
      .catch((e) =>
        console.error(
          `browser coverage: a take on unload failed: ${e.message}`,
        ),
      )
      .finally(() => cdpSend('Debugger.resume'))
  } else if (
    msg.method === 'Page.javascriptDialogOpening' &&
    msg.params.type === 'beforeunload'
  ) {
    // the leave-page prompt: left as a user who leaves anyway, and counted
    leavePrompts.push(groups)
    cdp('Page.handleJavaScriptDialog', { accept: true })
  } else if (msg.method === 'Page.javascriptDialogOpening') {
    // a prompt/confirm/alert freezes the page; fail with its text instead of hanging
    console.error(
      `test-browser: the page opened a ${msg.params.type} dialog: ${msg.params.message}`,
    )
    process.exit(1)
  } else if (msg.method === 'Runtime.exceptionThrown' && detour) detourErrors++
  else if (msg.method === 'Runtime.exceptionThrown')
    errors.push(
      msg.params.exceptionDetails.exception?.description ??
        msg.params.exceptionDetails.text,
    )
}
const CDP_TIMEOUT_MS = 15000
const cdpSend = (method, params = {}) =>
  new Promise((resolve, reject) => {
    const id = nextId++
    const timer = setTimeout(() => {
      pending.delete(id)
      reject(
        new Error(
          `test-browser: ${method} got no answer in ${CDP_TIMEOUT_MS} ms: ${JSON.stringify(params).slice(0, 300)}`,
        ),
      )
    }, CDP_TIMEOUT_MS)
    pending.set(id, {
      resolve: (v) => {
        clearTimeout(timer)
        resolve(v)
      },
      reject: (e) => {
        clearTimeout(timer)
        reject(e)
      },
    })
    ws.send(JSON.stringify({ id, method, params }))
  })
// precise coverage resets on each take: take it before every navigation, sum them at the end
const coverage = []
const PRECISE = { callCount: true, detailed: true }
const takeCoverage = async () =>
  coverage.push(...(await cdpSend('Profiler.takePreciseCoverage')).result)
// a navigation sent before about:blank finishes loading can hang: 6/6 plain runs under load
const toBlank = async (send = cdpSend) => {
  await send('Page.navigate', { url: 'about:blank' })
  await until('about:blank loaded', () =>
    cdpSend('Runtime.evaluate', {
      expression: `location.href === 'about:blank' && document.readyState === 'complete'`,
      returnByValue: true,
    }).then((r) => r.result.value || null),
  )
}
const cdp = async (method, params = {}) => {
  if (COVERAGE_DIR && (method === 'Page.navigate' || method === 'Page.reload'))
    await takeCoverage()
  // under precise coverage a page navigated straight to the next keeps its Wasm memory:
  // Instance() hits OOM after 127 manual loads. Passing through about:blank and a GC frees it.
  if (COVERAGE_DIR && method === 'Page.navigate') {
    detour = true
    await toBlank()
    await cdpSend('HeapProfiler.collectGarbage')
    detour = false
  }
  return cdpSend(method, params)
}
if (COVERAGE_DIR) {
  await cdpSend('Profiler.enable')
  await cdpSend('Profiler.startPreciseCoverage', PRECISE)
  // a page that reloads itself (restore, an update) would take its counts with it: pause it on the way out
  await cdpSend('Debugger.enable')
  await cdpSend('DOMDebugger.setEventListenerBreakpoint', {
    eventName: 'beforeunload',
  })
  await cdpSend('Page.addScriptToEvaluateOnNewDocument', {
    source: "addEventListener('beforeunload', () => {})",
  })
}
const writeCoverage = async () => {
  await takeCoverage()
  const bundles = {}
  for (const r of coverage) {
    if (bundles[r.url] || !r.url.startsWith(ORIGIN)) continue
    const path = new URL(r.url).pathname
    const built = join(outDir, path)
    const text = existsSync(`${built}.map`) ? readFileSync(built, 'utf8') : null
    if (text)
      bundles[r.url] = {
        base: pathToFileURL(built).href,
        lineLengths: text.split('\n').map((l) => l.length),
        map: JSON.parse(readFileSync(`${built}.map`, 'utf8')),
      }
  }
  const kept = coverage.filter((r) => bundles[r.url])
  assert.ok(kept.length, 'browser coverage: no script with a source map ran')
  mkdirSync(COVERAGE_DIR, { recursive: true })
  writeFileSync(
    join(COVERAGE_DIR, coverageFile(process.argv[1])),
    JSON.stringify({ result: kept, bundles }),
  )
  console.log(
    `browser coverage: ${kept.length} script runs from ${Object.keys(bundles).length} bundles`,
  )
}

const js = async (expression) => {
  const r = await cdp('Runtime.evaluate', {
    expression,
    awaitPromise: true,
    returnByValue: true,
  })
  if (r.exceptionDetails)
    throw new Error(
      `page threw: ${r.exceptionDetails.exception?.description ?? r.exceptionDetails.text}`,
    )
  return r.result.value
}
// the reset tick on the default image: present exactly when the shipped catalog says it asks
const ACK = `document.querySelector('[data-ui="flash-downgrade"] input[type=checkbox]')`
const ackIfAsked = async (route) => {
  const asks = defaultAsks(route)
  assert.equal(
    await js(`!!${ACK}`),
    asks,
    asks
      ? 'the default stable asks before it may reset the memory'
      : 'the default stable asks to reset with no newer layout offered',
  )
  if (asks) await js(`${ACK}.click()`)
}
// the scroll event lands a frame later and closes any tooltip, so let it pass before pointing
// null unless the element is laid out and on top at its centre: a hidden one would get a click at 0,0
const center = (selector) =>
  js(
    `(async () => { const e = ${selector}; if (!e) return null; e.scrollIntoView({ block: 'center' }); for (let i = 0; i < 3; i++) await new Promise(requestAnimationFrame); const r = e.getBoundingClientRect(); if (!r.width || !r.height) return null; const x = r.x + r.width / 2, y = r.y + r.height / 2; const top = document.elementFromPoint(x, y); return top && (e.contains(top) || top.contains(e)) ? [x, y] : null })()`,
  )
// modifiers: CDP bit mask, 2 = ctrl, 8 = shift
const mouse = async (type, [x, y], modifiers = 0) =>
  cdp('Input.dispatchMouseEvent', {
    type,
    x,
    y,
    modifiers,
    button: 'left',
    clickCount: type === 'mouseMoved' ? 0 : 1,
  })
const hover = async (selector) => mouse('mouseMoved', await center(selector))
const click = async (selector, modifiers = 0) => {
  const at = await center(selector)
  assert.ok(at, `nothing to click: ${selector}`)
  await mouse('mouseMoved', at, modifiers)
  await mouse('mousePressed', at, modifiers)
  await mouse('mouseReleased', at, modifiers)
}
// the algorithm: its button opens the grid of eight, a click there picks and shuts it
const ALGO = `document.querySelector('.algo-picked')`
const algoOption = (n) =>
  `document.querySelector('.algo-grid [aria-label="algorithm ${n}"]')`
const algoOpen = () => js(`!document.querySelector('.algo-grid').hidden`)
const algoKey = async (key) => {
  for (const type of ['keyDown', 'keyUp'])
    await cdp('Input.dispatchKeyEvent', { type, key, code: key })
}
const pickAlgorithm = async (n) => {
  if (!(await algoOpen())) await click(ALGO)
  await until('the algorithm grid', async () => (await algoOpen()) || null)
  await click(algoOption(n))
}
// the Library popups: the bars keep the everyday actions, the rest sits in a popup's rows and header
const INST_LIB = '#browser'
const PATCH_LIB = '#patch-library'
const LIBRARY_BUTTON = {
  [INST_LIB]: `document.querySelector('button[title="${TITLE.browse}"]')`,
  [PATCH_LIB]: `document.querySelector('button[title="${TITLE.patchLibrary}"]')`,
}
const isOpen = (lib) => js(`!!document.querySelector('${lib}')`)
const openLibrary = async (lib) => {
  if (!(await isOpen(lib))) await click(LIBRARY_BUTTON[lib])
  await until(`${lib} open`, async () => (await isOpen(lib)) || null)
  if (lib === INST_LIB)
    await click(
      `document.querySelector('#browser .browser-tabs a[data-tab="instruments"]')`,
    )
}
const closeLibrary = async (lib) => {
  if (!(await isOpen(lib))) return
  await click(`document.querySelector('${lib} button[title="Close"]')`)
  await until(`${lib} closed`, async () => !(await isOpen(lib)) || null)
}
// the row of the patch playing, or of the sound in the last clicked cell
const currentRow = (lib) =>
  `document.querySelector('${lib} nav.instrument-entry.current')`
const rowButton = (row, label) =>
  `${row}?.querySelector('button[aria-label="${label}"]')`
// a row's actions show on hover, over the name's end: point at its start
const pointAtRow = async (row) =>
  mouse(
    'mouseMoved',
    await js(
      `(() => { const a = ${row}.querySelector('a'); a.scrollIntoView({ block: 'center' }); const r = a.getBoundingClientRect(); return [r.x + 4, r.y + r.height / 2] })()`,
    ),
  )
const clickRow = async (row, label) => {
  await pointAtRow(row)
  await click(rowButton(row, label))
}
// one action on the current row, the popup closed again after
const currentAction = async (lib, label) => {
  await openLibrary(lib)
  await clickRow(currentRow(lib), label)
  await closeLibrary(lib)
}
const headerAction = async (lib, label) => {
  await openLibrary(lib)
  await click(
    `document.querySelector('${lib} > nav .toolbar button[aria-label="${label}"]')`,
  )
  await closeLibrary(lib)
}
// Ctrl + a letter key
const ctrl = async (key) => {
  for (const type of ['keyDown', 'keyUp'])
    await cdp('Input.dispatchKeyEvent', {
      type,
      key,
      code: `Key${key.toUpperCase()}`,
      windowsVirtualKeyCode: key.toUpperCase().charCodeAt(0),
      modifiers: 2,
    })
}
// Ctrl+Shift+<key>: redo
const ctrlShift = async (key) => {
  for (const type of ['keyDown', 'keyUp'])
    await cdp('Input.dispatchKeyEvent', {
      type,
      key: key.toUpperCase(),
      code: `Key${key.toUpperCase()}`,
      windowsVirtualKeyCode: key.toUpperCase().charCodeAt(0),
      modifiers: 2 | 8,
    })
}
const doubleClick = async (el, modifiers = 0) => {
  const { x, y } = await js(
    `(() => { const r = ${el}.getBoundingClientRect(); return { x: r.x + r.width / 2, y: r.y + r.height / 2 } })()`,
  )
  await cdp('Input.dispatchMouseEvent', { type: 'mouseMoved', x, y })
  for (const clickCount of [1, 2])
    for (const type of ['mousePressed', 'mouseReleased'])
      await cdp('Input.dispatchMouseEvent', {
        type,
        x,
        y,
        button: 'left',
        clickCount,
        modifiers,
      })
  await sleep(100)
}
// a view tab, and the render that shows its view. A click the browser drops (it does while the
// tutorial frame loads) reaches no listener and is sent again; one that arrived must switch the view
// System sections start folded; a test that uses one opens it, as a user would
const unfold = async () => {
  await until('the System sections', () =>
    js(`document.querySelectorAll('details.flasher').length || null`),
  )
  await js(
    `document.querySelectorAll('details.flasher:not([open]) > summary').forEach((s) => s.click())`,
  )
  await until('every System section open', () =>
    js(
      `document.querySelectorAll('details.flasher:not([open])').length === 0 || null`,
    ),
  )
}
// the tutorial's own document, loaded and its modules run: the iframe's first about:blank
// is also 'complete', and the src attribute is set before the load starts
const tutorialLoaded = (hash = '') =>
  `(() => { const w = document.querySelector('iframe.manual-frame')?.contentWindow; return (w?.location.pathname === ${JSON.stringify(MANUAL_FILE)} && w.location.hash === ${JSON.stringify(hash)} && w.document.readyState === 'complete') || null })()`
const toView = async (name) => {
  const tab = `[...document.querySelectorAll('.app-header a[data-view]')].find((a) => a.textContent.trim() === ${JSON.stringify(name)})`
  // Monitor sits in the ☰ menu: open it the way a user does
  if (await js(`!!${tab}.closest('[role="menu"][hidden]')`)) {
    await click(`document.querySelector('.more-menu > button')`)
    await until(`the menu holding ${name}`, () =>
      js(`!${tab}.closest('[role="menu"][hidden]') || null`),
    )
  }
  const dropped = await clickThrough(
    js,
    click,
    tab,
    `${tab}.classList.contains('active') || null`,
    `the ${name} tab`,
  )
  if (dropped)
    console.log(
      `browser: the ${name} tab dropped ${dropped} clicks, sent again`,
    )
  await js('new Promise(requestAnimationFrame)')
}
// owned, not just shown: a tab closed just before may hold the lock a moment, the page reclaims it later
const OWNED_EDITOR = `!!document.querySelector('button[title="${TITLE.browse}"]') && !document.querySelector('.tab-notice')`
const open = async (localState) => {
  await cdp('Page.navigate', { url: `${ORIGIN}/` })
  await until('the editor, owned by this tab', () => js(OWNED_EDITOR))
  if (localState === undefined) return
  await js(
    `(() => { localStorage.clear(); ${localState === null ? '' : `localStorage.setItem(${SK.lastState}, ${JSON.stringify(localState)})`} })()`,
  )
  await reloaded(
    () => cdp('Page.reload'),
    'the editor after reload, owned by this tab',
    OWNED_EDITOR,
  )
}
await cdp('Page.enable')
await cdp('Runtime.enable')
if (process.env.BROWSER_CPU_THROTTLE)
  await cdp('Emulation.setCPUThrottlingRate', {
    rate: Number(process.env.BROWSER_CPU_THROTTLE),
  })
// the protocol checks below replay against firmware main; the gate itself is test-browser-fw-gate's
await cdp('Page.addScriptToEvaluateOnNewDocument', { source: FW_MAIN_TARGET })
// the instrument browser's tab for a BROWSER_TABS key, and the key of the one shown
const browserTab = (t) =>
  `document.querySelector('#browser .browser-tabs a[data-tab="${t}"]')`
const activeTab = () =>
  js(
    `document.querySelector('#browser .browser-tabs a.active')?.dataset.tab ?? null`,
  )
let groups = 0
const ok = (label) => {
  groups++
  console.log(`browser: ${label}`)
}

// every control stays readable under the pointer: text vs the background actually behind it
const MIN_CONTRAST = 3 // WCAG 2.1 non-text and large-text minimum
const contrastSweep = async (scope) => {
  const n = await js(
    `(window.__ctl = [...document.querySelectorAll(${JSON.stringify(scope)})].filter((e) => { const r = e.getBoundingClientRect(); return r.width > 0 && r.height > 0 && getComputedStyle(e).visibility === 'visible' && e.textContent.trim() })).length`,
  )
  const bad = []
  for (let i = 0; i < n; i++) {
    const at = await center(`window.__ctl[${i}]`)
    await mouse('mouseMoved', at)
    const m = await js(`(() => {
      const e = window.__ctl[${i}]
      const rgba = (c) => (c.match(/[\\d.]+/g) || []).map(Number)
      const lum = ([r, g, b]) => { const f = (v) => { v /= 255; return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4 }; return 0.2126 * f(r) + 0.7152 * f(g) + 0.0722 * f(b) }
      let bg = null
      for (let x = e; x; x = x.parentElement) { const c = rgba(getComputedStyle(x).backgroundColor); if (c.length === 3 || (c.length === 4 && c[3] > 0.5)) { bg = c; break } }
      bg = bg ?? rgba(getComputedStyle(document.body).backgroundColor)
      const fg = rgba(getComputedStyle(e).color)
      const [a, b] = [lum(fg), lum(bg)].sort((p, q) => q - p)
      return { label: (e.title || e.textContent.trim()).slice(0, 30), ratio: +((a + 0.05) / (b + 0.05)).toFixed(2), fg: fg.join(','), bg: bg.join(','), disabled: e.disabled === true }
    })()`)
    if (!m.disabled && m.ratio < MIN_CONTRAST)
      bad.push(`${m.label} ${m.ratio}:1 (${m.fg} on ${m.bg})`)
  }
  return { n, bad }
}
await open(null)
const sweepEditor = await contrastSweep('a, button, select')
await click(`document.querySelector('button[title="${TITLE.browse}"]')`)
const sweepBrowser = await contrastSweep(
  '#browser a, #browser button, #browser select',
)
await click(`document.querySelector('#browser button[title="Close"]')`)
await toView('System')
await until('the System sections', () =>
  js(`document.querySelectorAll('details.flasher').length || null`),
)
assert.equal(
  await js(`document.querySelectorAll('details.flasher[open]').length`),
  0,
  'on a fresh profile every System section starts folded',
)
await unfold()
await until('the System page', () =>
  js(
    `document.querySelectorAll('.system-page button, .system-page a, .system-page select').length > 0`,
  ),
)
const sweepSystem = await contrastSweep(
  'main a, main button, main select, .system-page a, .system-page button, .system-page select',
)
await toView('Editor')
const bad = [...sweepEditor.bad, ...sweepBrowser.bad, ...sweepSystem.bad]
assert.deepEqual(
  bad,
  [],
  `hovered controls below ${MIN_CONTRAST}:1:\n  ${bad.join('\n  ')}`,
)
assert.ok(
  sweepEditor.n > 10 && sweepBrowser.n > 40 && sweepSystem.n > 0,
  `swept ${sweepEditor.n}/${sweepBrowser.n}/${sweepSystem.n}: a view went missing`,
)
ok(
  `${sweepEditor.n} editor, ${sweepBrowser.n} instrument-browser and ${sweepSystem.n} System controls readable under the pointer (>= ${MIN_CONTRAST}:1)`,
)

// the header: Editor and System centred, the active one bright and bold; ES|EN and ☰ right, Manual in ☰, Monitor too for admin
{
  await open(null)
  const header = () =>
    js(`(() => {
      const h = document.querySelector('.app-header')
      const look = (a) => { const c = getComputedStyle(a), r = a.getBoundingClientRect(); return { name: a.textContent.trim(), weight: c.fontWeight, color: c.color, size: c.fontSize, shadow: c.boxShadow, top: r.top, height: r.height } }
      return {
        landmark: h.querySelector('nav.view-tabs')?.getAttribute('aria-label') ?? null,
        areas: [...h.querySelectorAll('nav.view-tabs a[data-view]')].map((a) => a.textContent.trim()),
        end: [...h.querySelectorAll('.header-end > a')].map((a) => a.textContent.trim()),
        current: [...h.querySelectorAll('[aria-current="page"]')].map((a) => a.textContent.trim()),
        looks: [...h.querySelectorAll('nav.view-tabs a, .header-end > a')].map(look),
        menu: !!h.querySelector('.more-menu'),
        selects: h.querySelectorAll('select').length,
      }
    })()`)
  // the MIDI bar and System's output row, where main has them
  const midi = `({
    bar: [...document.querySelectorAll('section.panel.midi-panel > nav.midi > .field > .caption')].map((c) => c.textContent.trim()),
    out: !!document.querySelector('section.panel.midi-panel > nav.midi > .field > select.out'),
    system: [...document.querySelectorAll('.system-page > .system-midi > select')].length,
  })`
  const first = await header()
  assert.equal(first.landmark, 'Work areas', 'the areas are a named nav')
  assert.deepEqual(first.areas, ['Editor', 'System'], 'centred areas')
  assert.deepEqual(
    first.end,
    [],
    'right side: no loose links, Manual lives in ☰',
  )
  assert.equal(first.menu, true, 'the ☰ menu is there without admin too')
  assert.equal(first.selects, 0, 'no MIDI control in the header')
  const hex = readTheme()['pure-white'].slice(1)
  const pairs = hex.length === 3 ? [...hex].map((c) => c + c) : hex.match(/../g)
  const BRIGHT = `rgb(${pairs.map((h) => Number.parseInt(h, 16)).join(', ')})`
  const boxes = new Map()
  for (const view of ['System', 'Manual', 'Editor']) {
    await toView(view)
    const h = await header()
    assert.deepEqual(h.current, [view], `${view}: aria-current on it alone`)
    const tab = h.looks.find((l) => l.name !== view && l.name !== 'Manual')
    for (const l of h.looks) {
      const active = l.name === view
      assert.equal(
        active,
        l.weight === '500' && l.color === BRIGHT,
        `${view} shown: ${l.name} (${l.weight} ${l.color}) must be bold and bright only if it is the active one`,
      )
      assert.equal(
        l.shadow,
        active ? `${l.color} 0px -2px 0px 0px inset` : 'none',
        `${view} shown: ${l.name} must carry a 2px underline in its own colour only if it is the active one`,
      )
      assert.equal(
        l.size,
        tab.size,
        `${view} shown: ${l.name} is ${l.size}, the inactive tab ${tab.name} is ${tab.size}: Manual and the areas share one text size`,
      )
      const was = boxes.get(l.name) ?? boxes.set(l.name, l).get(l.name)
      assert.deepEqual(
        [l.top, l.height],
        [was.top, was.height],
        `${view} shown: ${l.name} moved or changed height with the active view`,
      )
    }
  }
  assert.deepEqual(
    await js(midi),
    {
      bar: ['MIDI Out', 'Controller In', 'Speed', 'Module'],
      out: true,
      system: 1,
    },
    'the MIDI bar keeps its four fields with MIDI Out first, System its output row',
  )
  // one typeface, self-hosted: section titles a touch heavier, X/Y/Z, voices and scenes never bold
  assert.deepEqual(
    await js(`document.fonts.ready.then(() => {
      const sel = ['nav.section-bar > span:first-child', '.modulation .axis label', '.instruments-matrix th > button.voice', '.instruments-matrix td.scene button']
      return { loaded: [...document.fonts].some((f) => f.family.replace(/"/g, '') === 'JetBrains Mono' && f.status === 'loaded'), looks: sel.map((s) => { const e = document.querySelector(s); if (!e) return s + ': missing'; const c = getComputedStyle(e); return s + ': ' + c.fontFamily.split(',')[0].replace(/"/g, '') + ' ' + c.fontWeight }) }
    })`),
    {
      loaded: true,
      looks: [
        'nav.section-bar > span:first-child: JetBrains Mono 500',
        '.modulation .axis label: JetBrains Mono 400',
        '.instruments-matrix th > button.voice: JetBrains Mono 400',
        '.instruments-matrix td.scene button: JetBrains Mono 400',
      ],
    },
    'JetBrains Mono, self-hosted, letters the section titles at 500 and X/Y/Z, voices and scenes at 400',
  )
  const USER_ITEMS = [
    'Manual',
    'Release notes',
    'Report a bug',
    'Editor source on GitHub',
    'Firmware source on GitHub',
  ]
  const items = () =>
    js(
      `[...document.querySelectorAll('.more-menu [role="menuitem"]')].map((i) => [i.textContent.trim(), i.getAttribute('href'), i.target])`,
    )
  const userItems = await items()
  const looks = await js(
    `[...document.querySelectorAll('.more-menu [role="menuitem"]')].map((i) => { const c = getComputedStyle(i); return [i.textContent.trim(), [c.fontFamily, c.fontSize, c.color, c.padding, c.backgroundColor, c.borderTopWidth, c.textAlign].join(' | ')] })`,
  )
  for (const [t, look] of looks)
    assert.equal(
      look,
      looks[0][1],
      `☰: ${t} looks unlike ${looks[0][0]}: every item, link or button, one look`,
    )
  assert.deepEqual(
    userItems.map(([t]) => t),
    USER_ITEMS,
    'user: ☰ holds Manual and the outside links, no Monitor',
  )
  assert.deepEqual(
    userItems.filter(([, href]) => href === null).map(([t]) => t),
    ['Report a bug'],
    '☰: Report a bug is the one item that opens a form in place, not a link',
  )
  for (const [t, href, target] of userItems
    .slice(1)
    .filter(([, href]) => href !== null))
    assert.ok(
      /^https:\/\/github\.com\/tercerbrazo\/cv2612_(editor|fw)\b|changelog-doc/.test(
        href,
      ) && target === '_blank',
      `${t}: ${href} must open the release notes or a source repo in a new tab`,
    )
  // admin: ☰ is an APG menu button, Monitor last
  await cdp('Page.navigate', { url: `${ORIGIN}/#admin` })
  await until('the ☰ menu', () =>
    js(`!!document.querySelector('.more-menu > button') || null`),
  )
  const menu = () =>
    js(`(() => {
      const b = document.querySelector('.more-menu > button'), m = document.getElementById(b.getAttribute('aria-controls'))
      return { popup: b.getAttribute('aria-haspopup'), expanded: b.getAttribute('aria-expanded'), role: m?.getAttribute('role'), hidden: m?.hidden, items: [...m.querySelectorAll('[role="menuitem"]')].map((i) => i.textContent.trim()), focus: document.activeElement === b ? 'button' : document.activeElement?.textContent.trim() }
    })()`)
  const key = async (k, code) => {
    for (const type of ['keyDown', 'keyUp'])
      await cdp('Input.dispatchKeyEvent', {
        type,
        key: k,
        code: k,
        windowsVirtualKeyCode: code,
        // Enter activates a button or link only with its text, as a real keypress has
        ...(k === 'Enter' && type === 'keyDown' ? { text: '\r' } : {}),
      })
  }
  const { focus: _, ...shut } = await menu()
  assert.deepEqual(
    shut,
    {
      popup: 'menu',
      expanded: 'false',
      role: 'menu',
      hidden: true,
      items: [...USER_ITEMS, 'Monitor'],
    },
    'admin: a closed menu button, Monitor after the user items',
  )
  await js(`document.querySelector('.more-menu > button').focus()`)
  await key('ArrowDown', 40)
  await until('↓ opens the menu on its first item', () =>
    js(`document.activeElement?.getAttribute('role') === 'menuitem' || null`),
  )
  assert.equal((await menu()).expanded, 'true', '↓ expands the button')
  await key('Escape', 27)
  const closed = await menu()
  assert.deepEqual(
    [closed.expanded, closed.hidden, closed.focus],
    ['false', true, 'button'],
    'Escape closes the menu and gives focus back to ☰',
  )
  await key('Enter', 13)
  await until('Enter opens the menu', () =>
    js(`document.activeElement?.getAttribute('role') === 'menuitem' || null`),
  )
  await key('End', 35)
  await until('End moves to Monitor', () =>
    js(`document.activeElement?.textContent.trim() === 'Monitor' || null`),
  )
  await key('Enter', 13)
  await until('Enter on Monitor opens it', () =>
    js(
      `document.querySelector('.app-header [aria-current="page"]')?.textContent === 'Monitor' || null`,
    ),
  )
  assert.equal((await menu()).hidden, true, 'picking an item closes the menu')
  await click(`document.querySelector('.more-menu > button')`)
  await until(
    'a click opens the menu',
    async () => (await menu()).expanded === 'true' || null,
  )
  assert.equal(
    await js(
      `document.elementFromPoint(5, 450)?.closest('button, a, input, select, [role], .more-menu') ?? null`,
    ),
    null,
    'the press outside lands on nothing that acts',
  )
  await mouse('mousePressed', [5, 450])
  await mouse('mouseReleased', [5, 450])
  await until(
    'a press outside closes the menu',
    async () => (await menu()).hidden || null,
  )
  // ↓ queues the focus of the first item for the next frame; leaving admin first unmounts the menu
  const before = errors.length
  await js(`(() => {
    const b = document.querySelector('.more-menu > button')
    b.focus()
    b.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowDown', bubbles: true }))
    document.addEventListener('keyup', () => { history.replaceState(null, '', location.pathname); dispatchEvent(new HashChangeEvent('hashchange')) }, { once: true })
    document.dispatchEvent(new KeyboardEvent('keyup', { bubbles: true }))
  })()`)
  await js(
    `new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(() => r(true))))`,
  )
  assert.deepEqual(
    [
      await js(
        `[...document.querySelectorAll('.more-menu [role="menuitem"]')].some((i) => i.textContent.trim() === 'Monitor')`,
      ),
      errors.slice(before),
    ],
    [false, []],
    'leaving admin while ↓ opens ☰: Monitor leaves the menu and its pending focus throws nothing',
  )
  // right side: the ES/EN switch (at most 70px), then ☰ last
  const SLOT_W = 70
  const room = `(() => {
    const h = document.querySelector('.app-header'), R = (e) => e.getBoundingClientRect()
    const name = (e) => e.className || e.textContent.trim()
    const items = [...h.querySelectorAll('.logo, .admin-badge, nav.view-tabs a, .header-end > a, .more-menu > button, .lang-switch')].filter((e) => R(e).width > 0)
    const hr = R(h), nav = R(h.querySelector('nav.view-tabs')), bad = []
    for (const [i, a] of items.entries()) {
      const r = R(a)
      if (r.left < hr.left || r.right > hr.right) bad.push(name(a) + ' spills out of the header')
      for (const b of items.slice(i + 1)) { const o = R(b); if (r.left < o.right && o.left < r.right && r.top < o.bottom && o.top < r.bottom) bad.push(name(a) + ' overlaps ' + name(b)) }
    }
    if (Math.abs(nav.left + nav.width / 2 - (hr.left + hr.width / 2)) > 1) bad.push('the areas leave the centre')
    const sw = h.querySelector('.header-end > .lang-switch'), end = h.querySelector('.header-end')
    if (end.lastElementChild !== h.querySelector('.header-end > .more-menu')) bad.push('☰ is not last on the right')
    if (sw?.nextElementSibling !== end.lastElementChild) bad.push('the language switch is not just before ☰')
    return { bad, n: items.length, fits: !!sw && R(sw).width <= ${SLOT_W} }
  })()`
  for (const width of [1400, 1100])
    for (const admin of [true, false]) {
      await cdp('Emulation.setDeviceMetricsOverride', {
        width,
        height: 900,
        deviceScaleFactor: 1,
        mobile: false,
      })
      if (admin) {
        await cdp('Page.navigate', { url: `${ORIGIN}/#admin` })
        await until('the ☰ menu', () =>
          js(`!!document.querySelector('.more-menu > button') || null`),
        )
      } else await open()
      assert.deepEqual(
        await js(room),
        { bad: [], n: admin ? 6 : 5, fits: true },
        `${admin ? 'admin' : 'user'} header at ${width}px: the ES/EN switch (at most ${SLOT_W}px) and ☰ must fit without overlap`,
      )
    }
  // the release notes' «Report it here» lands on /?bug: the form opens, and closing it drops the query
  await cdp('Page.navigate', { url: `${ORIGIN}/?bug` })
  await until('/?bug opens the bug report', () =>
    js(`!!document.querySelector('.bug-report form') || null`),
  )
  await click(
    `[...document.querySelectorAll('.bug-report button')].find((b) => b.textContent === 'Cancel')`,
  )
  await until('Cancel closes it and drops ?bug', () =>
    js(
      `(!document.querySelector('.bug-report') && location.search === '') || null`,
    ),
  )
  await cdp('Emulation.clearDeviceMetricsOverride')
  await open()
  await toView('Editor')
  await js(`location.hash = ''`)
  ok(
    'header: Editor | System centred, bold, bright and underlined only when active, aria-current follows the view, Manual in ☰, no MIDI control in it; the MIDI bar and System output row stay put; ☰ for everyone with Manual, release notes, bug report and the public repo, Monitor in it for admin only, a menu button (↓, End, Escape, Enter); ES|EN within 70px then ☰ last, no overlap at 1400 and 1100 px',
  )
}

// Escape cancels the innermost popup only, before the patch grid's own Escape (hold, selection)
{
  await open(null)
  const esc = async () => {
    for (const type of ['keyDown', 'keyUp'])
      await cdp('Input.dispatchKeyEvent', {
        type,
        key: 'Escape',
        code: 'Escape',
        windowsVirtualKeyCode: 27,
      })
    await js('new Promise(requestAnimationFrame)')
  }
  const content = () =>
    js(
      `(() => { const s = JSON.parse(localStorage.getItem(${SK.lastState}) ?? 'null'); return s && JSON.stringify([s.patches, s.library, s.selection, s.settings]) })()`,
    )
  // a hovered control's title moves to data-tip-title while its tooltip shows
  const BROWSE = `document.querySelector('button[title="${TITLE.browse}"], button[data-tip-title="${TITLE.browse}"]')`
  const BROWSER = `document.querySelector('#browser')`
  const browserView = () =>
    js(
      `!${BROWSER} ? 'closed' : document.querySelector('#browser td.cell') ? 'patch' : 'instruments'`,
    )
  const openBrowser = async () => {
    await click(BROWSE)
    await until('the browser', async () =>
      (await browserView()) === 'instruments' ? true : null,
    )
  }
  const toPatchView = async () => {
    await click(browserTab('patch'))
    await until('Copy from Patch', async () =>
      (await browserView()) === 'patch' ? true : null,
    )
  }
  await openBrowser()
  const before = await until('a saved state', content)
  await esc()
  assert.equal(await browserView(), 'closed', 'Escape closes the browser')
  // nested: Copy from Patch goes first, the browser stays
  await openBrowser()
  await toPatchView()
  await esc()
  assert.equal(
    await browserView(),
    'instruments',
    'Escape on Copy from Patch closes it and leaves the browser open',
  )
  await esc()
  assert.equal(
    await browserView(),
    'closed',
    'a second Escape closes the browser',
  )
  // opened straight into Copy from Patch, the stack is the same
  await openBrowser()
  await toPatchView()
  await click(`document.querySelector('#browser button[title="Close"]')`)
  await until('the browser closed', async () =>
    (await browserView()) === 'closed' ? true : null,
  )
  await click(BROWSE)
  await until('the browser back on Copy from Patch', async () =>
    (await browserView()) === 'patch' ? true : null,
  )
  await esc()
  assert.equal(
    await browserView(),
    'instruments',
    'reopened on Copy from Patch: Escape still closes Copy from Patch first',
  )
  // focus in the browser's own field: Escape is still a cancel
  await js(`document.querySelector('#browser nav select').focus()`)
  await esc()
  assert.equal(
    await browserView(),
    'closed',
    'Escape from the category field closes the browser',
  )
  await sleep(300)
  assert.equal(
    await content(),
    before,
    'no Escape changed the patch, library or selection',
  )

  // over a live hold: the popup closes, the note keeps playing; the next Escape stops it
  const noteBtn = `document.querySelector('section.instrument button[aria-label="note"]')`
  const holding = () => js(`${noteBtn}.getAttribute('aria-pressed') === 'true'`)
  await click(noteBtn)
  await until('the note holds', async () => ((await holding()) ? true : null))
  await openBrowser()
  await esc()
  assert.equal(
    await browserView(),
    'closed',
    'Escape closes the browser over a hold',
  )
  assert.equal(await holding(), true, 'and leaves the hold playing')
  await esc()
  await until('the next Escape stops the hold', async () =>
    (await holding()) ? null : true,
  )

  // over a multi-cell selection: the popup closes, the selection stays; the next Escape trims it
  const selection = async () =>
    JSON.parse(await js(`localStorage.getItem(${SK.lastState})`)).selection
  const cellAt = (sid, cid) =>
    `document.querySelectorAll('.instruments-matrix tbody tr')[${sid}].querySelectorAll('td.cell')[${cid}]`
  await click(cellAt(1, 1), 2)
  await click(cellAt(2, 2), 2)
  await until('three cells selected', async () =>
    (await selection()).length === 3 ? true : null,
  )
  await openBrowser()
  await esc()
  assert.equal(
    await browserView(),
    'closed',
    'Escape closes the browser over a selection',
  )
  await sleep(300)
  assert.equal((await selection()).length, 3, 'and keeps all three cells')
  await esc()
  await until('the next Escape trims the selection', async () =>
    (await selection()).length === 1 ? true : null,
  )

  // the tooltip goes with any Escape
  await mouse('mouseMoved', [2, 2])
  await hover(BROWSE)
  await until('the tooltip', () =>
    js(`!!document.querySelector('.tooltip-layer') || null`),
  )
  await esc()
  assert.equal(
    await js(`!!document.querySelector('.tooltip-layer')`),
    false,
    'Escape hides the tooltip',
  )

  // a shared-link card: Escape is «Not now», nothing joins the library
  const lib = FACTORY_SOUNDS
  const libBefore = await js(
    `JSON.stringify(JSON.parse(localStorage.getItem(${SK.lastState})).library)`,
  )
  await cdp('Page.navigate', {
    url: instrumentLinkUrl(`${ORIGIN}/`, 'Escaped Harp', lib[5]),
  })
  await until('the shared card', () =>
    js(`!!document.querySelector('.card-actions .primary') || null`),
  )
  await esc()
  assert.equal(
    await js(`!!document.querySelector('.instrument-card')`),
    false,
    'Escape closes the shared card',
  )
  assert.equal(await browserView(), 'closed', 'and opens no browser')
  await sleep(300)
  assert.equal(
    await js(
      `JSON.stringify(JSON.parse(localStorage.getItem(${SK.lastState})).library)`,
    ),
    libBefore,
    'Escape on the card adds nothing',
  )
  ok(
    'Escape cancels the innermost popup: browser, Copy from Patch, shared card, tooltip; a popup takes it before a hold or a selection',
  )
}

// System > Flash firmware: beside the release select, a link to that release's changelog section
{
  const wantOffer = publicOffer('midi')
  const releases = shippedCatalog().firmwares.filter((f) => f.autoEnter)
  const select = `document.querySelector('.flasher.firmware select')`
  await cdp('Page.navigate', { url: `${ORIGIN}/system` })
  await until('the release select', () =>
    js(`(${select}?.options.length ?? 0) > 0 || null`),
  )
  const offered = await js(
    `[...${select}.options].map((o) => [o.value, o.textContent])`,
  )
  assert.deepEqual(
    offered,
    wantOffer.map((f) => [f.id, f.dev ? `${f.label} · beta` : f.label]),
    'the public select offers the newest stable, then the newest beta if newer, marked',
  )
  assert.equal(
    await js(`${select}.value`),
    wantOffer[0].id,
    'the stable is the default',
  )
  // Report a bug (☰): a form in the editor, the module firmware prefilled, posted to Netlify
  const { bugReportBody } = await import('../src/utils/bugReport.ts')
  await js(`(() => {
    window.__bugPosts = []
    window.__bugAnswers = [404, 200]
    const real = window.fetch
    window.fetch = (url, init) => {
      if (init?.method === 'POST' && url === '/') { window.__bugPosts.push(init.body); return Promise.resolve(new Response('', { status: window.__bugAnswers.shift() })) }
      return real(url, init)
    }
  })()`)
  const firmware = await js(
    `document.querySelector('[data-ui="fw-target"] select').value`,
  )
  await click(`document.querySelector('.more-menu > button')`)
  await click(`document.querySelector('[data-ui="bug-report"]')`)
  await until('the bug report form', () =>
    js(`!!document.querySelector('.bug-report form') || null`),
  )
  assert.deepEqual(
    await js(
      `[...document.querySelectorAll('.bug-report input')].slice(0, 2).map((i) => i.value)`,
    ),
    [firmware, VERSION],
    'the bug form opens with the module firmware picked on System and the editor version',
  )
  await js(`(() => {
    const t = document.querySelector('.bug-report textarea')
    Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value').set.call(t, 'no sound')
    t.dispatchEvent(new Event('input', { bubbles: true }))
    document.querySelector('.bug-report form').requestSubmit()
  })()`)
  await until('the failed send', () =>
    js(
      `document.querySelector('.bug-report [role="alert"]')?.textContent || null`,
    ),
  )
  assert.deepEqual(
    await js(
      `[document.querySelector('.bug-report [role="alert"]').textContent, document.querySelector('.bug-report textarea').value, !!document.querySelector('.bug-report [role="status"]')]`,
    ),
    [
      'Not sent: the server answered 404. Try again in a moment.',
      'no sound',
      false,
    ],
    'a 404 says not sent, keeps what was typed and never reads as sent',
  )
  await js(`document.querySelector('.bug-report form').requestSubmit()`)
  await until('the report is sent', () =>
    js(
      `document.querySelector('.bug-report [role="status"]')?.textContent || null`,
    ),
  )
  const posted = bugReportBody({
    what: 'no sound',
    steps: '',
    firmware,
    editor: VERSION,
    contact: '',
  })
  assert.deepEqual(
    await js('window.__bugPosts'),
    [posted, posted],
    'Send posts the Netlify form, every field by its BUG_FIELDS name; the retry after a 404 posts it again',
  )
  await click(
    `[...document.querySelectorAll('.bug-report button')].find((b) => b.textContent === 'Close')`,
  )
  await until('the bug report closes', () =>
    js(`!document.querySelector('.bug-report') || null`),
  )
  const link = `${select}.nextElementSibling?.querySelector('a.changelog')`
  // each offered release, the default last so the page ends as it started
  for (const f of [...wantOffer].reverse()) {
    await js(
      `(() => { const s = ${select}; Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, 'value').set.call(s, ${JSON.stringify(f.id)}); s.dispatchEvent(new Event('change', { bubbles: true })) })()`,
    )
    const want = changelogUrl(f.version, DEFAULT_LANG)
    const got = await until(`the changelog link for ${f.id}`, () =>
      js(`${link}?.getAttribute('href') === ${JSON.stringify(want)} || null`),
    ).catch(() => null)
    assert.ok(
      got,
      `the link beside the select reads ${await js(`JSON.stringify([${link}?.getAttribute('href'), ${link}?.target])`)} for ${f.id}, want ${want} in a new tab`,
    )
    assert.equal(await js(`${link}.target`), '_blank')
  }
  const res = await fetch(`${ORIGIN}${CHANGELOG_FILE}`)
  assert.equal(res.status, 200, `GET ${CHANGELOG_FILE}`)
  const page = await res.text()
  for (const f of releases)
    assert.ok(
      page.includes(`<section id="${f.version}">`),
      `the served page has no section ${f.version}`,
    )
  await cdp('Page.navigate', {
    url: `${ORIGIN}${changelogUrl(releases[0].version, DEFAULT_LANG)}`,
  })
  const styled = await until('the changelog page', () =>
    js(
      `(document.getElementById(${JSON.stringify(releases[0].version)}) && getComputedStyle(document.body).fontFamily.includes('Inconsolata')) || null`,
    ),
  ).catch(() => null)
  assert.ok(
    styled,
    'the changelog page loads with its section and the manual stylesheet',
  )
  await open()
  const badge = await js(
    `JSON.stringify([document.querySelector('a.app-version')?.textContent, document.querySelector('a.app-version')?.getAttribute('href')])`,
  )
  assert.equal(
    badge,
    JSON.stringify([VERSION, CHANGELOG_FILE]),
    `the header shows the version ${VERSION} linking to ${CHANGELOG_FILE}`,
  )
  ok(
    `Header version ${VERSION} links to ${CHANGELOG_FILE}; changelog link beside the release select follows ${releases.length} releases to ${CHANGELOG_FILE}#<version>; the page serves 200 with their sections`,
  )
}

// System > Instrument bank ▶: the buffer it plays is the C3 D3 E3 phrase, levelled like every other
{
  await js(
    `(() => { window.__played = []; const start = AudioBufferSourceNode.prototype.start; AudioBufferSourceNode.prototype.start = function (...a) { const u = new Uint8Array(this.buffer.getChannelData(0).slice().buffer); let b = ''; for (let i = 0; i < u.length; i += 8192) b += String.fromCharCode(...u.subarray(i, i + 8192)); window.__played.push({ rate: this.buffer.sampleRate, b64: btoa(b) }); return start.apply(this, a) } })()`,
  )
  await toView('System')
  await unfold()
  await until('the bank positions', () =>
    js(`document.querySelectorAll('.bank-slot').length > 0`),
  )
  const slotOf = (name) =>
    `[...document.querySelectorAll('.bank-slot')].find((r) => r.querySelector('select').selectedOptions[0]?.textContent === ${JSON.stringify(name)})`
  await js(
    `(() => { const d = ${slotOf('DX Piano 01')}?.closest('details'); if (d) d.open = true })()`,
  )
  const heard = []
  for (const name of ['DX Piano 01', 'Brass Section']) {
    assert.ok(
      await js(`!!${slotOf(name)}`),
      `no bank position shows ${name}: ${await js(`JSON.stringify([location.pathname, !!document.querySelector(".system-page"), document.querySelectorAll(".bank-slots").length, document.querySelector(".bank-size select")?.value])`)}`,
    )
    await click(`${slotOf(name)}.querySelector('button.preview')`)
    const got = await until(`${name} to render`, () =>
      js(`window.__played.length > ${heard.length} && window.__played.at(-1)`),
    )
    const b = Buffer.from(got.b64, 'base64')
    const x = new Float32Array(b.buffer, b.byteOffset, b.length / 4)
    const lufs = momentaryMax(x, got.rate)
    heard.push(
      `${name} ${(x.length / got.rate).toFixed(1)} s ${lufs.toFixed(1)} LUFS`,
    )
    assert.ok(
      Math.abs(x.length / got.rate - PREVIEW_PHRASE_S) < 0.01,
      `${name}: ${x.length / got.rate} s, the phrase is ${PREVIEW_PHRASE_S} s`,
    )
    assert.ok(
      Math.abs(lufs - TARGET_LUFS) < 1,
      `${name}: ${lufs} LUFS, target ${TARGET_LUFS}`,
    )
  }
  ok(`System bank ▶ plays in Chrome: ${heard.join(', ')}`)
}

// saved state: a real version 15 save loads with the user's instrument
// the instrument area: pictures never reset; each init button resets its own scope and nothing else
{
  await open(null)
  await click(`document.querySelector('button[title="${TITLE.browse}"]')`)
  await click(
    `document.querySelector('#browser .instrument-entry a[data-name="DX Piano 01"]')`,
  )
  await closeLibrary(INST_LIB)
  const cellName = () =>
    js(
      `document.querySelector('.instruments-matrix td.cell.active').textContent`,
    )
  await until(
    'DX Piano 01 in the active cell',
    async () => (await cellName()) === 'DX Piano 01' || null,
  )
  const ops = () =>
    js(
      `[...document.querySelectorAll('.channel .operator')].map((o) => [...o.querySelectorAll('.slider span')].map((s) => s.textContent).join(' '))`,
    )
  assert.deepEqual(
    await js(
      `[...document.querySelectorAll('.op-badge')].map((b) => b.textContent)`,
    ),
    ['1', '2', '3', '4'],
    'columns are numbered as the diagram boxes',
  )
  for (const d of [1, 2, 3, 4])
    assert.ok(
      await js(
        `!!document.querySelector('.algo-picked svg.algorithm .op${d}')`,
      ),
      `diagram box ${d} carries its operator colour`,
    )
  assert.deepEqual(
    await js(
      `[...document.querySelectorAll('.algo-grid [role="option"]')].map((b) => [...b.querySelectorAll('svg.algorithm g:not(.algo-fb)')].map((g) => (g.querySelector('rect') ? '' : '!') + g.textContent).sort().join(''))`,
    ),
    Array(8).fill('1234'),
    'each of the eight diagrams draws its four numbered boxes',
  )
  // shape only: every attack peaks at the top; with TL a tl-60 modulator peaks at -45 dB, near the floor
  const peaks = await js(
    `[...document.querySelectorAll('.channel .operator .envelope polyline')].map((p) => Math.min(...p.getAttribute('points').trim().split(' ').map((xy) => +xy.split(',')[1])))`,
  )
  assert.equal(peaks.length, 4)
  for (const [i, y] of peaks.entries())
    assert.ok(y < 2, `operator ${i + 1} envelope peaks at the top, at y=${y}`)
  // the Instrument bar names the cell and what is in it, and holds the instrument actions
  assert.deepEqual(
    await js(
      `[document.querySelector('nav.section-bar .cell-ref').textContent, document.querySelector('section.instrument nav.section-bar > select').selectedOptions[0].textContent]`,
    ),
    ['scene A · voice 1', 'DX Piano 01'],
  )
  assert.ok(
    await js(
      `!!document.querySelector('nav.section-bar button[title="${TITLE.browse}"]') && !document.querySelector('.instruments nav button[title="${TITLE.browse}"]')`,
    ),
    'instrument actions sit in the Instrument bar, not the Patch bar',
  )
  // ▶ in the Instrument bar holds a note on the live chip; an unsaved edit reaches it while it sounds
  await js(
    `(() => { window.__chip = []; const post = MessagePort.prototype.postMessage; MessagePort.prototype.postMessage = function (m, ...r) { if (m && (m.scene || m.live)) window.__chip.push(JSON.parse(JSON.stringify(m))); return post.call(this, m, ...r) } })()`,
  )
  const noteButton = `document.querySelector('section.instrument nav.section-bar button[aria-label="note"]')`
  await click(noteButton)
  const keyed = await until('the note keyed on the chip', () =>
    js(`window.__chip.find((m) => m.live && m.scene) ?? null`),
  )
  assert.ok(keyed.gain > 0, `the held note is levelled: gain ${keyed.gain}`)
  await js(
    `(() => { const r = document.querySelectorAll('.channel .operator')[3].querySelectorAll('input[type=range]')[2]; Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(r, '60'); r.dispatchEvent(new Event('input', { bubbles: true })) })()`,
  )
  const live = await until('the edit reaches the held note', () =>
    js(`window.__chip.find((m) => m.scene && !m.live) ?? null`),
  )
  assert.notDeepEqual(
    live.scene,
    keyed.scene,
    'an unsaved edit changes what ▶ is playing',
  )
  await click(noteButton)
  await until(
    '▶ stops',
    async () =>
      (await js(`${noteButton}.getAttribute('aria-pressed')`)) === 'false' ||
      null,
  )
  await js(
    `(() => { const r = document.querySelectorAll('.channel .operator')[3].querySelectorAll('input[type=range]')[2]; Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(r, '10'); r.dispatchEvent(new Event('input', { bubbles: true })) })()`,
  )
  await until(
    'the edit undone',
    async () => (await cellName()) === 'DX Piano 01' || null,
  )
  // save / revert / save as… in the bar: each only when it applies; a factory sound is only ever copied
  const actions = () =>
    js(
      `[...document.querySelectorAll('section.instrument nav.section-bar .toolbar button:not(:disabled)')].map((b) => b.getAttribute('aria-label')).filter((t) => ['save', 'save as…', 'revert'].includes(t))`,
    )
  const setTl4 = (v) =>
    js(
      `(() => { const r = document.querySelectorAll('.channel .operator')[3].querySelectorAll('input[type=range]')[2]; Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(r, '${v}'); r.dispatchEvent(new Event('input', { bubbles: true })) })()`,
    )
  const textButton = (t) =>
    `document.querySelector('section.instrument nav.section-bar .toolbar button[aria-label="${t}"]')`
  assert.deepEqual(
    await actions(),
    ['save as…'],
    'a clean sound offers only a copy',
  )
  await setTl4(60)
  await until('dirty', async () => (await cellName()) !== 'DX Piano 01' || null)
  assert.deepEqual(
    await actions(),
    ['revert', 'save as…'],
    'an edited factory sound can be copied or reverted, never overwritten',
  )
  await click(textButton('revert'))
  await until(
    'reverted',
    async () => (await cellName()) === 'DX Piano 01' || null,
  )
  assert.deepEqual(await actions(), ['save as…'])
  await js(
    `window.__asked = null; window.prompt = (_, d) => ((window.__asked = d), d)`,
  )
  await click(textButton('save as…'))
  await until(
    'saved as a copy',
    async () => (await cellName()) === 'DX Piano 01 (2)' || null,
  )
  assert.equal(
    await js('window.__asked'),
    'DX Piano 01 (2)',
    'save as… offers a free name',
  )
  await setTl4(60)
  await until(
    'the copy dirty',
    async () => (await cellName()) !== 'DX Piano 01 (2)' || null,
  )
  assert.deepEqual(
    await actions(),
    ['save', 'revert', 'save as…'],
    'an edited user sound can be saved over',
  )
  await click(textButton('save'))
  await until(
    'saved',
    async () => (await cellName()) === 'DX Piano 01 (2)' || null,
  )
  assert.deepEqual(await actions(), ['save as…'])
  await setTl4(10)
  await click(textButton('save'))
  await until(
    'saved back',
    async () => (await cellName()) === 'DX Piano 01 (2)' || null,
  )
  // save as… keeps the cell's unsaved edits: the cell plays the copy, clean
  await setTl4(33)
  await until(
    'edited before save as',
    async () => (await cellName()) !== 'DX Piano 01 (2)' || null,
  )
  await click(textButton('save as…'))
  await until(
    'save as… takes the edit',
    async () => (await cellName()) === 'DX Piano 01 (3)' || null,
  )
  // a click in the Library loads the sound and leaves the Library open, to try the next one
  await click(`document.querySelector('button[title="${TITLE.browse}"]')`)
  await click(
    `document.querySelector('#browser .instrument-entry a[data-name="DX Piano 01"]')`,
  )
  await until(
    'back on DX Piano 01',
    async () => (await cellName()) === 'DX Piano 01' || null,
  )
  assert.ok(await isOpen(INST_LIB), 'the Library stays open after a pick')
  await closeLibrary(INST_LIB)
  // both bars: everyday actions only, in the same columns; the icons drawn, of one size
  const bar = (panel) =>
    js(
      `[...document.querySelectorAll('section.${panel} nav.section-bar .toolbar > .group')].map((g) => [...g.children].map((b) => { const r = b.getBoundingClientRect(); const i = b.querySelector('svg.icon')?.getBoundingClientRect(); return { tag: b.tagName, label: b.getAttribute('aria-label'), right: Math.round(r.right), w: Math.round(r.width), h: Math.round(r.height), icon: i && [Math.round(i.width), Math.round(i.height), Math.round(i.x + i.width / 2 - r.x - r.width / 2), Math.round(i.y + i.height / 2 - r.y - r.height / 2)], text: b.textContent.trim() } }))`,
    )
  const [patchBar, instBar] = [await bar('patch'), await bar('instrument')]
  assert.deepEqual(
    patchBar.map((g) => g.map((b) => b.label)),
    [['live'], ['patch library']],
  )
  assert.deepEqual(
    instBar.map((g) => g.map((b) => b.label)),
    [['note', 'arpeggio'], ['save', 'revert', 'save as…'], ['library']],
  )
  const flat = (b) => b.flat()
  assert.deepEqual(
    flat(patchBar).map((b) => b.right),
    flat(instBar)
      .slice(-flat(patchBar).length)
      .map((b) => b.right),
    'every Patch action sits in the column of its Instrument twin',
  )
  const [libraries, icons] = [...flat(patchBar), ...flat(instBar)].reduce(
    ([t, i], b) => (b.text ? [[...t, b], i] : [t, [...i, b]]),
    [[], []],
  )
  for (const b of icons)
    assert.deepEqual(
      [b.w, b.h, b.icon, b.text],
      [25, 25, [14, 14, 0, 0], ''],
      `${b.label}: a 25px box with a centred 14px drawn icon, no typed glyph`,
    )
  assert.deepEqual(
    libraries.map((b) => [b.label, b.text, b.h, b.w === libraries[0].w]),
    [
      ['patch library', 'Library', 25, true],
      ['library', 'Library', 25, true],
    ],
    'each bar ends in a «Library» text button, one size in both',
  )
  // ▶ holds one note and ⟳ loops an arpeggio; Escape, the button again, or another cell stops them
  const holdBtn = `document.querySelector('section.instrument button[aria-label="arpeggio"]')`
  const noteBtn = `document.querySelector('section.instrument button[aria-label="note"]')`
  const pressed = (b = holdBtn) => js(`${b}.getAttribute('aria-pressed')`)
  await click(noteBtn)
  await until('the note holds', async () =>
    (await pressed(noteBtn)) === 'true' ? true : null,
  )
  await click(holdBtn)
  await until('the arpeggio takes over', async () =>
    (await pressed()) === 'true' && (await pressed(noteBtn)) === 'false'
      ? true
      : null,
  )
  await click(holdBtn)
  await until('the arpeggio stops', async () =>
    (await pressed()) === 'false' ? true : null,
  )
  await click(holdBtn)
  await until('hold on', async () =>
    (await pressed()) === 'true' ? true : null,
  )
  await sleep(600)
  assert.equal(await pressed(), 'true', 'still holding after a few notes')
  await js(`document.activeElement.blur()`)
  for (const type of ['keyDown', 'keyUp'])
    await cdp('Input.dispatchKeyEvent', {
      type,
      key: 'Escape',
      code: 'Escape',
      windowsVirtualKeyCode: 27,
    })
  await until('Escape stops it', async () =>
    (await pressed()) === 'false' ? true : null,
  )
  await click(holdBtn)
  await until('hold on again', async () =>
    (await pressed()) === 'true' ? true : null,
  )
  await click(holdBtn)
  await until('the button stops it', async () =>
    (await pressed()) === 'false' ? true : null,
  )
  // ✎ on an edited factory sound makes it yours, edits included; the factory one stays as it was
  const tl4Value = () =>
    js(
      `document.querySelectorAll('.channel .operator')[3].querySelectorAll('input[type=range]')[2].value`,
    )
  const factoryTl = await tl4Value()
  await setTl4(77)
  await until(
    'dirty again',
    async () => (await cellName()) !== 'DX Piano 01' || null,
  )
  await currentAction(INST_LIB, 'rename')
  await until(
    'renamed into a copy',
    async () => (await cellName()) === 'DX Piano 01 (4)' || null,
  )
  assert.equal(await tl4Value(), '77', 'the copy keeps the edits')
  await click(`document.querySelector('button[title="${TITLE.browse}"]')`)
  await click(
    `document.querySelector('#browser .instrument-entry a[data-name="DX Piano 01"]')`,
  )
  await closeLibrary(INST_LIB)
  await until(
    'back on the factory sound',
    async () => (await cellName()) === 'DX Piano 01' || null,
  )
  assert.equal(await tl4Value(), factoryTl, 'the factory sound is untouched')
  // ⧉ on the open patch's Library row duplicates it under a free name
  const patchSelect = `document.querySelector('section.patch nav.section-bar > select')`
  const firstPid = await js(`${patchSelect}.value`)
  await currentAction(PATCH_LIB, 'duplicate')
  await until(
    'patch duplicated',
    async () => (await js(`${patchSelect}.value`)) !== firstPid || null,
  )
  assert.equal(
    await js(`${patchSelect}.selectedOptions[0].textContent`),
    'Init (2)',
    'the duplicate gets a free name',
  )
  assert.equal(
    await cellName(),
    'DX Piano 01',
    'the duplicate holds the same cells',
  )
  // the Instrument bar's grip drops the sound being edited, unsaved edits included, onto a cell
  const gridCell = (sid, cid) =>
    `document.querySelectorAll('.instruments-matrix tbody tr')[${sid}].querySelectorAll('td.cell')[${cid}]`
  await setTl4(66)
  await until(
    'A1 edited',
    async () => (await cellName()) !== 'DX Piano 01' || null,
  )
  await js(
    `(() => { const dt = new DataTransfer(); const fire = (el, type) => el.dispatchEvent(new DragEvent(type, { bubbles: true, cancelable: true, dataTransfer: dt })); fire(document.querySelector('section.instrument nav.section-bar .grip'), 'dragstart'); const to = ${gridCell(1, 1)}; fire(to, 'dragover'); fire(to, 'drop') })()`,
  )
  await until(
    'dropped on B2',
    async () =>
      (await js(`${gridCell(1, 1)}.textContent`)) === 'DX Piano 01 (*)' || null,
  )
  // the dropped-on cell is the one being edited now, so further edits go to the copy
  assert.equal(
    await js(`document.querySelector('nav.section-bar .cell-ref').textContent`),
    'scene B · voice 2',
    'the drop selects the cell it landed on',
  )
  assert.equal(await tl4Value(), '66', 'B2 holds A1 with its edits')
  await click(gridCell(0, 0))
  // a real mouse drag, start to drop: the page's CSS must let both grips start one
  const realDrag = async (grip, target) => {
    await cdp('Input.setInterceptDrags', { enabled: true })
    const intercepted = new Promise((resolve) => {
      const on = (m) => {
        const d = JSON.parse(m.data)
        if (d.method !== 'Input.dragIntercepted') return
        ws.removeEventListener('message', on)
        resolve(d.params.data)
      }
      ws.addEventListener('message', on)
      setTimeout(() => resolve(null), 3000)
    })
    const [x, y] = await center(grip)
    await mouse('mouseMoved', [x, y])
    await mouse('mousePressed', [x, y])
    for (let i = 1; i <= 5; i++)
      await mouse('mouseMoved', [x + i * 8, y + i * 8])
    const data = await intercepted
    const [tx, ty] = await center(target)
    if (data)
      for (const type of ['dragEnter', 'dragOver', 'drop'])
        await cdp('Input.dispatchDragEvent', { type, x: tx, y: ty, data })
    await mouse('mouseReleased', [tx, ty])
    await cdp('Input.setInterceptDrags', { enabled: false })
    return data?.items.map((i) => i.mimeType) ?? []
  }
  assert.ok(
    (
      await realDrag(
        `document.querySelector('section.instrument nav.section-bar .grip')`,
        gridCell(2, 4),
      )
    ).includes(CELL_DRAG),
    'the Instrument bar ⠿ starts a real drag carrying the cell',
  )
  await until(
    'a real drop on C5',
    async () =>
      (await js(`${gridCell(2, 4)}.textContent`)) === 'DX Piano 01 (*)' || null,
  )
  await mouse('mouseMoved', await center(gridCell(2, 4)))
  assert.ok(
    (
      await realDrag(`${gridCell(2, 4)}.querySelector('.grip')`, gridCell(3, 5))
    ).includes(CELL_DRAG),
    'a cell ⠿ starts a real drag carrying the cell',
  )
  await until(
    'a real drop on D6',
    async () =>
      (await js(`${gridCell(3, 5)}.textContent`)) === 'DX Piano 01 (*)' || null,
  )
  // a cell's own ⠿ carries it the same way: onto another cell, or onto the Instrument bar
  const dragCell = (from, to) =>
    js(
      `(() => { const dt = new DataTransfer(); const fire = (el, type) => el.dispatchEvent(new DragEvent(type, { bubbles: true, cancelable: true, dataTransfer: dt })); const grip = ${from}.querySelector('.grip'); grip.dispatchEvent(new MouseEvent('mousedown', { bubbles: true })); fire(grip, 'dragstart'); const to = ${to}; fire(to, 'dragover'); fire(to, 'drop'); const later = ${gridCell(3, 5)}; later.dispatchEvent(new MouseEvent('mouseover', { bubbles: true, relatedTarget: to })) })()`,
    )
  const activeCells = () =>
    js(`document.querySelectorAll('.instruments-matrix td.cell.active').length`)
  await dragCell(gridCell(1, 1), gridCell(2, 2))
  await until(
    'B2 copied to C3',
    async () =>
      (await js(`${gridCell(2, 2)}.textContent`)) === 'DX Piano 01 (*)' || null,
  )
  assert.equal(
    await activeCells(),
    1,
    'dragging a ⠿ does not start a range selection',
  )
  await click(gridCell(3, 0))
  await dragCell(
    gridCell(1, 1),
    `document.querySelector('section.instrument nav.section-bar')`,
  )
  await until(
    'B2 loaded into the selected D1',
    async () =>
      (await js(`${gridCell(3, 0)}.textContent`)) === 'DX Piano 01 (*)' || null,
  )
  assert.equal(await tl4Value(), '66', 'D1 got B2 with its edits')
  await click(gridCell(0, 0))
  await js(
    `(() => { const s = ${patchSelect}; Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, 'value').set.call(s, ${JSON.stringify(firstPid)}); s.dispatchEvent(new Event('change', { bubbles: true })) })()`,
  )
  // grid selection as in a spreadsheet: shift+click spans a rectangle, ctrl+click takes a cell out
  const cell = (sid, cid) =>
    `document.querySelectorAll('.instruments-matrix tbody tr')[${sid}].querySelectorAll('td.cell')[${cid}]`
  const selected = () =>
    js(
      `[...document.querySelectorAll('.instruments-matrix tbody tr')].flatMap((tr, s) => [...tr.querySelectorAll('td.cell')].map((td, c) => td.classList.contains('active') ? 'ABCD'[s] + (c + 1) : null)).filter(Boolean).join(' ')`,
    )
  assert.equal(await selected(), 'A1')
  await click(cell(2, 1), 8)
  assert.equal(
    await selected(),
    'A1 A2 B1 B2 C1 C2',
    'shift+click selects the rectangle from A1',
  )
  assert.equal(
    await js(`document.querySelector('nav.section-bar .cell-ref').textContent`),
    '6 cells',
    'the Instrument bar edits all six',
  )
  await click(cell(1, 0), 2)
  assert.equal(
    await selected(),
    'A1 A2 B2 C1 C2',
    'ctrl+click takes a selected cell out',
  )
  // DX Piano and Init disagree on OP1 mul: the slider reads mixed; a click on its thumb unifies them
  const mul1 = `document.querySelectorAll('.channel .operator')[0].querySelector('.slider')`
  assert.ok(await js(`${mul1}.classList.contains('mixed')`), 'OP1 mul is mixed')
  const mixedCount = () =>
    js(`document.querySelectorAll('.channel .slider.mixed').length`)
  const mixedBefore = await mixedCount()
  // passing through with Tab, or a right-click, must not unify the cells
  await js(`document.querySelector('.channel .slider input').focus()`)
  for (let i = 0; i < 30; i++) {
    await cdp('Input.dispatchKeyEvent', {
      type: 'keyDown',
      key: 'Tab',
      code: 'Tab',
      windowsVirtualKeyCode: 9,
    })
    await cdp('Input.dispatchKeyEvent', {
      type: 'keyUp',
      key: 'Tab',
      code: 'Tab',
      windowsVirtualKeyCode: 9,
    })
  }
  const thumbAt = () =>
    js(
      `(() => { const i = ${mul1}.querySelector('input'); i.scrollIntoView({ block: 'center' }); const r = i.getBoundingClientRect(); if (!r.width || !r.height) throw new Error('the mul slider is not laid out'); return [r.x + 8 + (r.width - 16) * (i.value / i.max), r.y + r.height / 2] })()`,
    )
  const right = await thumbAt()
  await cdp('Input.dispatchMouseEvent', {
    type: 'mousePressed',
    x: right[0],
    y: right[1],
    button: 'right',
    clickCount: 1,
  })
  await cdp('Input.dispatchMouseEvent', {
    type: 'mouseReleased',
    x: right[0],
    y: right[1],
    button: 'right',
    clickCount: 1,
  })
  await sleep(200)
  assert.equal(
    await mixedCount(),
    mixedBefore,
    'Tab and right-click leave mixed sliders mixed',
  )
  const thumb = await thumbAt()
  await mouse('mouseMoved', thumb)
  await mouse('mousePressed', thumb)
  await mouse('mouseReleased', thumb)
  await until('OP1 mul unified', () =>
    js(`!${mul1}.classList.contains('mixed') || null`),
  )
  await click(cell(3, 5))
  await click(cell(0, 0))
  assert.equal(await selected(), 'A1', 'a plain click selects one cell again')
  assert.ok(
    await js(`!document.querySelector('#browser')`),
    'a plain click on an unselected cell does not open the library',
  )
  // over several cells, the sliders show the last clicked one's values, not the first selected's
  const sliderValues = () =>
    js(
      `[...document.querySelectorAll('.channel input[type=range]')].map((i) => i.value).join(',')`,
    )
  await click(cell(1, 0))
  const alone = { B1: await sliderValues() }
  await click(cell(0, 0))
  alone.A1 = await sliderValues()
  assert.notEqual(
    alone.A1,
    alone.B1,
    'A1 and B1 must differ for this check to mean anything',
  )
  await click(cell(1, 0), 2)
  assert.equal(await selected(), 'A1 B1')
  assert.equal(
    await sliderValues(),
    alone.B1,
    'with A1 and B1 selected and B1 clicked last, the sliders show B1 (the edited cell), not A1',
  )
  await click(cell(3, 5))
  await click(cell(0, 0))
  assert.equal(await selected(), 'A1')
  // a pick over unsaved edits asks nothing: the picker, the library and Copy from Patch; Ctrl+Z brings them back
  const tl4 = (v) =>
    js(
      `(() => { const r = document.querySelectorAll('.channel .operator')[3].querySelectorAll('input[type=range]')[2]; Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(r, '${v}'); r.dispatchEvent(new Event('input', { bubbles: true })) })()`,
    )
  const tl4Was = await js(
    `document.querySelectorAll('.channel .operator')[3].querySelectorAll('input[type=range]')[2].value`,
  )
  await tl4(60)
  await until(
    'A1 edited',
    async () => (await cellName()) !== 'DX Piano 01' || null,
  )
  await js(
    `window.__asked = []; window.confirm = (m) => (window.__asked.push(m), false)`,
  )
  const backToEdited = async (what) => {
    await ctrl('z')
    await until(
      `Ctrl+Z after ${what}`,
      async () => (await cellName()) === 'DX Piano 01 (*)' || null,
    )
  }
  await js(
    `(() => { const sel = document.querySelector('section.instrument nav.section-bar > select'); const other = [...sel.options].find((o) => !o.selected).value; Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, 'value').set.call(sel, other); sel.dispatchEvent(new Event('change', { bubbles: true })) })()`,
  )
  await until(
    'the picked instrument',
    async () => !(await cellName()).startsWith('DX Piano 01') || null,
  )
  await backToEdited('a pick')
  await click(cell(0, 0))
  await until('the library window', () =>
    js(`!!document.querySelector('#browser') || null`),
  )
  await js(
    `[...document.querySelectorAll('#browser .instruments-list nav a')].find((a) => a.textContent === 'Harp').click()`,
  )
  await until('Harp', async () => (await cellName()) === 'Harp' || null)
  assert.ok(
    await js(`!!document.querySelector('#browser')`),
    'a library pick leaves the library open',
  )
  await backToEdited('a library pick')
  await click(browserTab('patch'))
  await until('the patch cells', () =>
    js(`document.querySelectorAll('#browser td.cell').length || null`),
  )
  await js(`document.querySelectorAll('#browser td.cell')[5].click()`)
  await until(
    'the copy from the patch',
    async () => (await cellName()) !== 'DX Piano 01 (*)' || null,
  )
  await backToEdited('a copy from the patch')
  assert.deepEqual(await js(`window.__asked`), [], 'no dialog on the way')
  await click(browserTab('instruments'))
  await click(`document.querySelector('#browser [title="Close"]')`)
  await until('the library closed', () =>
    js(`document.querySelector('#browser') ? null : true`),
  )
  await js(`window.confirm = () => true`)
  await tl4(tl4Was)
  await until(
    'A1 clean again',
    async () => (await cellName()) === 'DX Piano 01' || null,
  )
  // al is picked from a grid of diagrams; in learn mode a click on its button binds al instead
  const activeAl = () =>
    js(`Number(document.querySelector('.algo-picked .n')?.textContent)`)
  assert.equal(await activeAl(), 1, 'DX Piano 01 is algorithm 1')
  assert.equal(await algoOpen(), false, 'only the picked diagram shows')
  await click(ALGO)
  await until('the algorithm grid', async () => (await algoOpen()) || null)
  assert.deepEqual(
    await js(
      `(() => { const all = [...document.querySelectorAll('.algo-grid [role="option"]')]; return { shown: all.filter((b) => b.getBoundingClientRect().height > 0).length, selected: all.filter((b) => b.getAttribute('aria-selected') === 'true').map((b) => b.getAttribute('aria-label')) } })()`,
    ),
    { shown: 8, selected: ['algorithm 1'] },
    'the grid shows all eight and marks the picked one',
  )
  // arrows walk the grid without picking; Escape shuts it and gives the focus back
  const focused = () => js(`document.activeElement.getAttribute('aria-label')`)
  await until(
    'the picked one focused',
    async () => (await focused()) === 'algorithm 1' || null,
  )
  for (const [k, want] of [
    ['ArrowDown', 'algorithm 5'],
    ['ArrowDown', 'algorithm 5'],
    ['ArrowRight', 'algorithm 6'],
    ['ArrowUp', 'algorithm 2'],
    ['Home', 'algorithm 0'],
    ['End', 'algorithm 7'],
  ]) {
    await algoKey(k)
    assert.equal(await focused(), want, `${k} in the algorithm grid`)
  }
  await algoKey('Escape')
  await until(
    'the grid shut by Escape',
    async () => !(await algoOpen()) || null,
  )
  assert.equal(await focused(), 'algorithm: 1', 'Escape returns to the button')
  assert.equal(await activeAl(), 1, 'looking around picks nothing')
  // a press elsewhere shuts it too
  await click(ALGO)
  await until('the algorithm grid', async () => (await algoOpen()) || null)
  await click(`document.querySelector('nav.section-bar > span')`)
  await until(
    'the grid shut by a press outside',
    async () => !(await algoOpen()) || null,
  )
  await pickAlgorithm(4)
  await until(
    'algorithm 4 picked',
    async () => (await activeAl()) === 4 || null,
  )
  assert.equal(await algoOpen(), false, 'a pick shuts the grid')
  await pickAlgorithm(1)
  await until('algorithm 1 again', async () => (await activeAl()) === 1 || null)
  await click(`document.querySelector('a[title="Bind parameters to X"]')`)
  await click(ALGO)
  await until('al bound to X', () =>
    js(`!!document.querySelector('.algo-strip label i.x') || null`),
  )
  assert.equal(
    await activeAl(),
    1,
    'a learn-mode click binds, it does not pick',
  )
  assert.equal(await algoOpen(), false, 'nor does it open the grid')
  const bindX = () => js(`document.querySelector('.axis.x a.bind').textContent`)
  assert.equal(await bindX(), 'done · 1', 'the X button counts what X drives')
  assert.ok(
    await js(`!!document.querySelector('.learn-hint')`),
    'binding shows how to finish',
  )
  await click(ALGO)
  await until('al unbound', () =>
    js(`!document.querySelector('.algo-strip label i.x') || null`),
  )
  await click(`document.querySelector('a[title="Bind parameters to X"]')`)
  assert.equal(await bindX(), 'bind · 0')
  // all / none under each axis: everything to that axis, then only that axis lets go
  const axisText = (a) =>
    js(`document.querySelector('.axis.${a} a.bind').textContent`)
  const axisAction = (a, t) =>
    `document.querySelector('.axis.${a} .bind-row ${t === 'all' ? 'button.all' : '.x-button'}')`
  await click(axisAction('y', 'all'))
  assert.equal(
    await axisText('y'),
    'bind · 37',
    'all binds the 5 channel and 32 operator parameters',
  )
  await click(axisAction('x', 'none'))
  assert.equal(
    await axisText('y'),
    'bind · 37',
    "none on X leaves Y's bindings alone",
  )
  await click(axisAction('y', 'none'))
  assert.equal(
    await js(
      `document.querySelector('nav.midi a[title="Sync MIDI"]').dataset.title`,
    ),
    'Pick a MIDI Out first',
    'with no MIDI Out the greyed actions say why',
  )
  // the ? beside Modulation opens the tutorial tab at its section, without reloading the editor
  await js(`window.__stayed = true`)
  await click(`document.querySelector('a.help')`)
  await until('tutorial frame at #mod', () =>
    js(
      // input sent while the frame is still loading never reaches the page
      tutorialLoaded('#mod'),
    ),
  )
  assert.ok(
    await js(`window.__stayed === true`),
    'the ? does not reload the page',
  )
  assert.equal(await js(`location.pathname + location.hash`), '/manual#mod')
  const frameHash = `document.querySelector('iframe.manual-frame').contentWindow.location.hash`
  await js(`location.hash = '#feedback'`)
  await until('a pasted section reaching the tutorial', () =>
    js(`${frameHash} === '#feedback' || null`),
  )
  await js(`${frameHash} = '#algoritmos'`)
  await until('the section the tutorial reports, in the URL', () =>
    js(`location.pathname + location.hash === '/manual#algoritmos' || null`),
  ).catch(async (e) => {
    const at = await js(`[location.pathname + location.hash, ${frameHash}]`)
    throw new Error(`${e.message}; editor at ${at[0]}, tutorial at ${at[1]}`)
  })
  assert.ok(await js(`window.__stayed === true`), 'a section change reloaded')
  const activeView = `document.querySelector('.app-header a[data-view].active')?.textContent.trim()`
  await js(`location.hash = '#programmer'`)
  await until('a legacy #programmer link turned into #admin', () =>
    js(`location.hash === '#admin' || null`),
  )
  assert.equal(await js(activeView), 'System', '#programmer opens System')
  ok(
    'on /manual a pasted section scrolls the tutorial and its section lands in the URL; #programmer becomes #admin on System',
  )
  await js(`location.hash = ''`)
  await toView('Editor')
  assert.equal(await axisText('y'), 'bind · 0', 'none unbinds that axis')
  assert.ok(await js(`!document.querySelector('.learn-hint')`))
  const before = await ops()
  assert.match(before[0], /^×9 \+3 60 /, `OP1 loaded: ${before[0]}`)
  for (let i = 0; i < 4; i++)
    await click(
      `document.querySelectorAll('.channel .operator .envelope svg')[${i}]`,
    )
  assert.deepEqual(await ops(), before, 'clicking the pictures changes nothing')
  assert.equal(await cellName(), 'DX Piano 01')
  await click(
    `document.querySelector('button[title="Reset operator 2 to Init"]')`,
  )
  const after = await until('OP2 reset', async () => {
    const o = await ops()
    return INIT_OP.test(o[1]) ? o : null
  }).catch(async () => ops())
  assert.match(after[1], INIT_OP, `OP2 back to Init: ${after[1]}`)
  assert.deepEqual(
    [after[0], after[2], after[3]],
    [before[0], before[2], before[3]],
    'the other operators keep their values',
  )
  assert.deepEqual(
    await js(
      `[...document.querySelectorAll('.algo-grid svg.algorithm')].map((s) => s.querySelectorAll('.head.out').length)`,
    ),
    Array(8).fill(1),
    'each diagram points its output',
  )
  // the feedback loop on operator 1's box: faint at fb 0, lit above it
  const loops = () =>
    js(
      `({ picked: document.querySelector('.algo-picked .algo-fb').classList.contains('off') ? 'faint' : 'lit', all: document.querySelectorAll('.algo-strip .algo-fb').length })`,
    )
  const setFb = (v) =>
    js(
      `(() => { const r = [...document.querySelectorAll('.channel .slider')].find((s) => s.dataset.param === 'fb').querySelector('input'); Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(r, '${v}'); r.dispatchEvent(new Event('input', { bubbles: true })) })()`,
    )
  for (const [v, picked] of [
    [5, 'lit'],
    [0, 'faint'],
  ]) {
    await setFb(v)
    await until(
      `the feedback loop ${picked} at fb ${v}`,
      async () => (await loops()).picked === picked || null,
    )
  }
  assert.equal((await loops()).all, 9, 'all eight and the picked one draw it')
  await click(`document.querySelector('button[title="${TITLE.browse}"]')`)
  await click(
    `document.querySelector('#browser .instrument-entry a[data-name="Init"]')`,
  )
  await closeLibrary(INST_LIB)
  await until(
    'Init in the active cell',
    async () => (await cellName()) === 'Init' || null,
  )
  for (const o of await ops())
    assert.match(o, INIT_OP, `every operator Init: ${o}`)
  ok(
    'operator columns: numbered, shape-only envelopes, pictures inert, × resets one operator, the feedback loop on operator 1 faint at fb 0',
  )
}

// MIDI In: a keyboard (faked, headless Chrome has none) plays the edited instrument on the chip worklet
{
  const fake = await cdp('Page.addScriptToEvaluateOnNewDocument', {
    source: `(() => {
      const input = { id: 'kbd', name: 'Test Keys', onmidimessage: null }
      window.__keys = (bytes) => input.onmidimessage?.({ data: new Uint8Array(bytes) })
      const ma = { inputs: new Map([['kbd', input]]), outputs: new Map(), onstatechange: null }
      navigator.requestMIDIAccess = async () => ma
      window.__posted = []
      const post = MessagePort.prototype.postMessage
      MessagePort.prototype.postMessage = function (m, ...r) { if (m && (m.live || m.scene)) window.__posted.push(JSON.parse(JSON.stringify(m))); return post.call(this, m, ...r) }
    })()`,
  })
  await open(null)
  await until('the fake keyboard listed', () =>
    js(
      `[...document.querySelectorAll('select.in option')].some((o) => o.textContent === 'Test Keys') || null`,
    ),
  )
  await selectOption(
    js,
    `document.querySelector('select.in')`,
    'kbd',
    'MIDI In',
  )
  await click(`document.querySelector('button[title="${TITLE.browse}"]')`)
  await click(
    `document.querySelector('#browser .instrument-entry a[data-name="DX Piano 01"]')`,
  )
  await closeLibrary(INST_LIB)
  // a tap faster than the engine loads must not leave a key held
  await js(`window.__keys([0x90, 62, 100]); window.__keys([0x80, 62, 0])`)
  await js(`window.__keys([0x90, 60, 100])`)
  await until('a key-on reaches the chip', () =>
    js(
      `window.__posted.some((m) => m.live?.some(([p, r, v]) => r === 0x28 && (v & 0xf0) === 0xf0)) || null`,
    ),
  )
  const on = await js(
    `window.__posted.find((m) => m.live?.some(([, r, v]) => r === 0x28 && (v & 0xf0) === 0xf0))`,
  )
  // DX Piano 01 is algorithm 1: channel 0's feedback/algorithm register 0xB0 carries it
  assert.ok(
    on.scene.writes.some(([p, r, v]) => p === 0 && r === 0xb0 && (v & 7) === 1),
    'the notes play the edited instrument',
  )
  const keyOns = await js(
    `window.__posted.filter((m) => m.live?.some(([, r, v]) => r === 0x28 && (v & 0xf0) === 0xf0)).length`,
  )
  assert.equal(keyOns, 1, 'the quick tap released before loading never keys on')
  // a held note keeps its channel while others come and go and free ones remain
  const held =
    on.live.find(([, r, v]) => r === 0x28 && (v & 0xf0) === 0xf0)[2] & 7
  await js(`window.__posted.length = 0`)
  const keyOnCount = () =>
    js(
      `window.__posted.filter((m) => m.live?.some(([, r, v]) => r === 0x28 && (v & 0xf0) === 0xf0)).length`,
    )
  // six notes: enough for a plain round-robin to come back to the held channel
  const taps = [64, 65, 67, 69, 71, 72]
  for (const [i, k] of taps.entries()) {
    await js(`window.__keys([0x90, ${k}, 100])`)
    await until(
      `note ${k} keys on`,
      async () => (await keyOnCount()) > i || null,
    )
    await js(`window.__keys([0x80, ${k}, 0])`)
  }
  assert.ok(
    await js(
      `!window.__posted.some((m) => m.live?.some(([, r, v]) => r === 0x28 && (v & 7) === ${held}))`,
    ),
    'a held note is not cut while free channels remain',
  )
  await js(`window.__posted.length = 0`)
  await js(
    `(() => { const r = document.querySelectorAll('.channel .operator')[3].querySelectorAll('input[type=range]')[2]; Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(r, '40'); r.dispatchEvent(new Event('input', { bubbles: true })) })()`,
  )
  await until('an edit while the key is held goes to the chip', () =>
    js(`window.__posted.some((m) => m.scene && !m.live) || null`),
  )
  await js(`window.__keys([0x80, 60, 0])`)
  await until('the key-off reaches the chip', () =>
    js(
      `window.__posted.some((m) => m.live?.some(([p, r, v]) => r === 0x28 && (v & 0xf0) === 0)) || null`,
    ),
  )
  // the chip's key register (0x28) writes, in order: [channel bits, keyed]
  const keys = () =>
    js(
      `window.__posted.flatMap((m) => m.live ?? []).filter(([, r]) => r === 0x28).map(([, , v]) => [v & 7, (v & 0xf0) === 0xf0])`,
    )
  const ons = async () => (await keys()).filter(([, on]) => on).map(([c]) => c)
  const press = async (k, n) => {
    await js(`window.__keys([0x90, ${k}, 100])`)
    await until(
      `note ${k} keys on`,
      async () => (await ons()).length >= n || null,
    )
  }
  await js(`window.__posted.length = 0`)
  const full = [48, 50, 52, 53, 55, 57]
  for (const [i, k] of full.entries()) await press(k, i + 1)
  const taken = await ons()
  assert.equal(
    new Set(taken).size,
    6,
    `six held notes take the six channels: ${taken}`,
  )
  await press(59, 7)
  assert.equal(
    (await ons())[6],
    taken[0],
    "with every channel held, a new note takes the oldest held note's channel",
  )
  await js(`window.__keys([0x90, 50, 100])`)
  await sleep(300)
  assert.equal(
    (await ons()).length,
    7,
    'a key already down is not struck again',
  )
  for (const k of [50, 52, 53, 55, 57, 59])
    await js(`window.__keys([0x80, ${k}, 0])`)
  await js(`window.__posted.length = 0`)
  await js(`window.__keys([0xb0, ${PEDAL_CC}, ${PEDAL_DOWN_MIN}])`)
  await press(62, 1)
  const kept = (await ons())[0]
  // a strike writes key-off then key-on: look only at what the release writes
  await js(`window.__posted.length = 0`)
  await js(`window.__keys([0x80, 62, 0])`)
  await sleep(300)
  assert.ok(
    !(await keys()).some(([c, on]) => c === kept && !on),
    'with the pedal down, a released key keeps sounding',
  )
  await press(62, 1)
  assert.equal(
    (await ons())[0],
    kept,
    'a key the pedal holds strikes its own channel again',
  )
  await js(`window.__posted.length = 0`)
  await js(`window.__keys([0x80, 62, 0])`)
  await js(`window.__keys([0xb0, ${PEDAL_CC}, ${PEDAL_DOWN_MIN - 1}])`)
  await until(
    'lifting the pedal keys the kept note off',
    async () => (await keys()).some(([c, on]) => c === kept && !on) || null,
  )
  await cdp('Page.removeScriptToEvaluateOnNewDocument', {
    identifier: fake.identifier,
  })
  // with the library open, the row reached, before it is loaded; on closing, the cell again
  const algorithmOf = async (k) => {
    await js(`window.__posted.length = 0`)
    await js(`window.__keys([0x90, ${k}, 100])`)
    const al = await until(`note ${k} keys on`, () =>
      js(
        `(() => { const m = window.__posted.find((m) => m.live?.some(([, r, v]) => r === 0x28 && (v & 0xf0) === 0xf0)); return m ? [m.scene.writes.find(([p, r]) => p === 0 && r === 0xb0)[2] & 7] : null })()`,
      ),
    )
    await js(`window.__keys([0x80, ${k}, 0])`)
    return al[0]
  }
  await click(`document.querySelector('button[title="${TITLE.browse}"]')`)
  await js(
    `document.querySelector('#browser .instrument-entry a[data-name="Init"]').focus()`,
  )
  assert.equal(await algorithmOf(60), 7, 'the library: the highlighted row')
  await closeLibrary(INST_LIB)
  assert.equal(await algorithmOf(60), 1, 'the library closed: the cell')
  ok(
    'MIDI In: a keyboard plays the edited instrument, edits sound while held; a full chip steals the oldest note, the pedal keeps released keys',
  )
}

// pb is one symmetric control: it writes both bend ranges
{
  await open(null)
  await js(
    `(() => { const r = [...document.querySelectorAll('.slider')].find((d) => d.querySelector('label').textContent === 'pb').querySelector('input'); Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(r, '7'); r.dispatchEvent(new Event('input', { bubbles: true })) })()`,
  )
  const bend = await until('the bend range saved', () =>
    js(
      `(() => { const s = JSON.parse(localStorage.getItem(${SK.lastState}) ?? '{}').settings; return s?.pbu === 7 ? [s.pbu, s.pbd] : null })()`,
    ),
  )
  assert.deepEqual(bend, [7, 7], 'pb sets up and down together')
  // an older save with different ranges reads as mixed, not as the up range alone
  const saved = JSON.parse(await js(`localStorage.getItem(${SK.lastState})`))
  saved.settings.pbu = 2
  saved.settings.pbd = 12
  await open(JSON.stringify(saved))
  const pbMixed = () =>
    js(
      `[...document.querySelectorAll('.slider')].find((d) => d.querySelector('label').textContent === 'pb').classList.contains('mixed')`,
    )
  assert.equal(await pbMixed(), true, 'pb with pbu ≠ pbd shows as mixed')
  ok('pb: one control writes both bend ranges')
}

// Category narrows the library; a save from before categories (filter '') shows all of it
{
  await open(fixtureV15)
  await click(`document.querySelector('button[title="${TITLE.browse}"]')`)
  const CATEGORY = `document.querySelector('#browser nav select')`
  const names = () =>
    js(
      `[...document.querySelectorAll('#browser .instrument-entry a')].map((a) => a.textContent)`,
    )
  const mine = Object.values(JSON.parse(fixtureV15).library)
    .filter((e) => !e.system)
    .map((e) => e.name)
  await until('the library', async () => (await names()).length || null)
  assert.equal(await js(`${CATEGORY}.value`), 'ALL')
  assert.equal(
    (await names()).length,
    FACTORY_SOUNDS.length + mine.length,
    'ALL lists every factory and user instrument',
  )
  const show = async (c) => {
    await js(
      `(() => { const s = ${CATEGORY}; Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, 'value').set.call(s, ${JSON.stringify(c)}); s.dispatchEvent(new Event('change', { bubbles: true })) })()`,
    )
    await sleep(200)
    return (await names()).sort()
  }
  const bass = FACTORY_JSON.filter((e) => e.category === 'BASS').map(
    (e) => e.name,
  )
  assert.equal(bass.length, 11)
  assert.deepEqual(
    await show('BASS'),
    bass.sort(),
    'BASS lists its 11, no other',
  )
  assert.deepEqual(await show('USER'), mine.sort(), 'USER lists the user’s own')
  const titles = () =>
    js(
      `[...document.querySelectorAll('#browser .instruments-list h4')].map((h) => h.textContent)`,
    )
  assert.deepEqual(
    await titles(),
    ['Your instruments'],
    'USER: no group titles',
  )
  await show('BASS')
  assert.deepEqual(await titles(), [], 'one category: no group titles')
  assert.equal((await show('ALL')).length, FACTORY_SOUNDS.length + mine.length)
  // the list and the groups, derived from the factory file in CATEGORIES order
  const used = CATEGORIES.filter(
    (c) =>
      FACTORY_JSON.some((e) => e.category === c) ||
      (c === USER_CATEGORY && mine.length > 0),
  )
  assert.deepEqual(
    await js(`[...${CATEGORY}.options].map((o) => o.value)`),
    ['ALL', ...used],
    'the Category list: ALL and the categories something is in',
  )
  const skipped = CATEGORIES.filter((c) => !used.includes(c))
  assert.ok(skipped.includes('ARP'), 'fixture: ARP is empty')
  const factoryGroups = [null, ...CATEGORIES]
    .map((c) => [
      c,
      FACTORY_JSON.filter((e) => (e.category ?? null) === c)
        .map((e) => e.name)
        .sort(),
    ])
    .filter(([, names]) => names.length)
  const shown = await js(`(() => {
    const out = [[null, []]]
    for (const el of document.querySelectorAll('#browser .instruments-list h4, #browser .instruments-list nav.instrument-entry a')) {
      if (el.tagName === 'H4') out.push([el.textContent, []])
      else out.at(-1)[1].push(el.textContent)
    }
    return out.map(([t, n]) => [t, n.sort()])
  })()`)
  assert.deepEqual(
    shown,
    [...factoryGroups, ['Your instruments', mine.sort()]],
    'ALL: the uncategorized first and untitled, each category under its title in CATEGORIES order, the user’s own last',
  )
  // a title is a thin rule, not the bordered box: no taller than an entry row
  const look = await js(`(() => {
    const h = document.querySelector('#browser .instruments-list h4'), s = getComputedStyle(h)
    const row = document.querySelector('#browser nav.instrument-entry').getBoundingClientRect().height
    return { h: h.getBoundingClientRect().height, row, top: s.borderTopWidth, left: s.borderLeftWidth, bottom: s.borderBottomWidth }
  })()`)
  assert.ok(
    look.h <= look.row,
    `a group title is ${look.h} px tall, an entry row ${look.row} px`,
  )
  assert.deepEqual(
    [look.top, look.left],
    ['0px', '0px'],
    'a group title has no box around it',
  )
  await click(`document.querySelector('#browser button[title="Close"]')`)
  ok(
    `Category: BASS lists its 11 factory instruments, USER the user’s own; ${skipped.join(' ')} not offered (empty); ALL in ${factoryGroups.length} groups under ${factoryGroups.length - 1} titles of ${look.h} px (rows ${look.row} px)`,
  )
}

await open(fixtureV15)
await click(`document.querySelector('button[title="${TITLE.browse}"]')`)
const rows = await js(
  `[...document.querySelectorAll('#browser nav.instrument-entry a')].map((a) => a.textContent)`,
)
assert.ok(
  rows.includes('Fixture Bass'),
  'the v15 user instrument is in the library',
)
assert.equal(
  rows.length,
  FACTORY_SOUNDS.length + 1,
  "the factory instruments + the user's",
)
ok('a version 15 save opens with its user instrument and the factory bank')

// every row's ▶ is visible, and the row does not shift when its other buttons appear
const ROW = (name) =>
  `[...document.querySelectorAll('#browser nav.instrument-entry')].find((n) => n.querySelector('a').textContent === ${JSON.stringify(name)})`
const play = (name) => `${ROW(name)}.querySelector('button.preview')`
const hidden = await js(
  `[...document.querySelectorAll('#browser button.preview')].filter((b) => getComputedStyle(b).visibility !== 'visible' || b.getBoundingClientRect().width === 0).length`,
)
assert.equal(hidden, 0, `${hidden} ▶ buttons are not visible`)
const widthBefore = await js(
  `${ROW('SyncLead')}.querySelector('a').getBoundingClientRect().width`,
)
await hover(play('SyncLead'))
assert.equal(
  await js(
    `${ROW('SyncLead')}.querySelector('a').getBoundingClientRect().width`,
  ),
  widthBefore,
  'the row keeps its width on hover',
)
const look = await js(
  `(() => { const s = getComputedStyle(${play('SyncLead')}); return [s.color, s.backgroundColor] })()`,
)
assert.notEqual(
  look[0],
  look[1],
  `the hovered ▶ is drawn in its own background colour: ${look}`,
)
ok(
  `all ${rows.length} ▶ visible; hovered ▶ ${look[0]} on ${look[1]}; row width steady`,
)

// the tooltip: opaque, untinted, not clipped by the scrolling list, no native duplicate
const tip = await until('the tooltip', () =>
  js(
    `(() => { const t = document.querySelector('.tooltip-layer'); if (!t || getComputedStyle(t).visibility !== 'visible') return null; const s = getComputedStyle(t), r = t.getBoundingClientRect(); return { text: t.textContent, opacity: s.opacity, filter: s.filter, inView: r.left >= 0 && r.top >= 0 && r.right <= innerWidth && r.bottom <= innerHeight, native: ${play('SyncLead')}.getAttribute('title') } })()`,
  ),
)
assert.deepEqual(tip, {
  text: 'Preview (emulated YM2612)',
  opacity: '1',
  filter: 'none',
  inView: true,
  native: null,
})
await mouse('mouseMoved', [2, 2]) // the page margin: nothing with a tooltip
await until('the tooltip to close', () =>
  js(`!document.querySelector('.tooltip-layer')`),
)
assert.equal(
  await js(`${play('SyncLead')}.getAttribute('title')`),
  'Preview (emulated YM2612)',
  'the title comes back',
)
const TOOLBAR_NOTE = `document.querySelector('section.instrument nav.section-bar button[aria-label="note"]')`
const noteTitle = await js(`${TOOLBAR_NOTE}.title`)
const toolbarTip = await (async () => {
  await click(
    `document.querySelector('#browser .close, #browser button[title="Close"]') ?? [...document.querySelectorAll('#browser button')].find((b) => b.textContent.trim() === 'x')`,
  )
  await hover(TOOLBAR_NOTE)
  assert.equal(
    (await js(
      `document.querySelector('.tooltip-layer')?.textContent ?? null`,
    )) === 'Close',
    false,
    'no tooltip left over from the closed modal',
  )
  return until('the toolbar tooltip', () =>
    js(
      `(() => { const t = document.querySelector('.tooltip-layer'); return t && getComputedStyle(t).visibility === 'visible' && [t.textContent, getComputedStyle(t).filter, getComputedStyle(t).color] })()`,
    ),
  )
})()
assert.equal(toolbarTip[0], noteTitle)
assert.equal(
  toolbarTip[1],
  'none',
  'the grayscale toolbar does not tint its tooltip',
)
ok(
  `tooltips: opaque, untinted (${toolbarTip[2]}), inside the viewport, native title muted and restored`,
)

// ▶ turns into a steady ■ from the click until its sample ends, moves to the next one played, and a click on ■ stops
await click(`document.querySelector('button[title="${TITLE.browse}"]')`)
const playing = `[...document.querySelectorAll('#browser button.preview.playing')].map((b) => b.closest('nav').querySelector('a').textContent)`
const glyph = (name) => js(`${play(name)}.getAttribute('aria-label')`)
await click(play('SyncLead'))
assert.deepEqual(await js(playing), ['SyncLead'], '■ from the click')
assert.equal(await glyph('SyncLead'), 'stop')
assert.equal(
  await js(`getComputedStyle(${play('SyncLead')}).animationName`),
  'none',
  'steady, no blink',
)
await sleep(300)
await click(play('SyncLead'))
assert.deepEqual(await js(playing), [], 'a click on ■ stops')
assert.equal(await glyph('SyncLead'), 'play')
await sleep(300)
assert.deepEqual(await js(playing), [], 'stays stopped')
await click(play('SyncLead'))
await sleep(500)
await click(play('Chimes B'))
assert.deepEqual(
  await until('Chimes B to take over', () =>
    js(playing).then((p) => p[0] === 'Chimes B' && p),
  ),
  ['Chimes B'],
)
const t0 = Date.now()
await until(
  'the sample to end',
  () => js(playing).then((p) => p.length === 0),
  8000,
)
const lasted = Date.now() - t0
assert.ok(
  lasted > 2500,
  `■ went back to ▶ after ${lasted} ms, before the ${PREVIEW_PHRASE_S} s sample ended`,
)
ok(
  `▶ shows a steady ■ until the sample ends, stops on a click, hands over to the next preview, stops ${lasted} ms later with the sample`,
)

// an unreadable save: fresh editor, the save kept byte for byte until dismissed
const v14 = JSON.stringify({ ...JSON.parse(fixtureV15), version: 14 })
await open(v14)
assert.ok(
  await js(`!!document.querySelector('.rescue-notice')`),
  'the rescue notice shows',
)
const keptV14 = () =>
  js(`localStorage.getItem(${SK.unreadable}) === ${JSON.stringify(v14)}`)
assert.equal(await keptV14(), true, 'kept byte for byte')
// any edit saves the fresh state over lastState: open and close the browser
await click(`document.querySelector('button[title="${TITLE.browse}"]')`)
await click(`document.querySelector('#browser button[title="Close"]')`)
assert.equal(
  await js(`JSON.parse(localStorage.getItem(${SK.lastState})).version`),
  CURRENT,
  'the fresh state was saved',
)
await reloaded(
  () => cdp('Page.reload'),
  'the notice after a reload',
  `!!document.querySelector('.rescue-notice')`,
)
assert.equal(
  await keptV14(),
  true,
  'still kept after the fresh state was saved',
)
// a second unreadable save at boot joins the first under unreadable.more
const newer = JSON.stringify({
  ...JSON.parse(fixtureV15),
  version: CURRENT + 1,
})
await js(`localStorage.setItem(${SK.lastState}, ${JSON.stringify(newer)})`)
await reloaded(
  () => cdp('Page.reload'),
  'the editor after a reload onto a newer save',
  `!!document.querySelector('.rescue-notice')`,
)
assert.match(
  await js(`document.querySelector('.rescue-notice').textContent`),
  TWO_SAVES_KEPT,
  'a second unreadable save is said beside the first',
)
assert.deepEqual(
  await js(
    `[localStorage.getItem(${SK.unreadable}), JSON.parse(localStorage.getItem(${SK.unreadableMore}))]`,
  ),
  [v14, [newer]],
  'the first stays where it was, the second is kept byte for byte beside it',
)
await click(
  `[...document.querySelectorAll('.rescue-notice button')].find((b) => b.textContent === 'Dismiss')`,
)
assert.deepEqual(
  await js(
    `[localStorage.getItem(${SK.unreadable}), localStorage.getItem(${SK.unreadableMore})]`,
  ),
  [null, null],
  'dismiss clears both',
)
assert.ok(await js(`!document.querySelector('.rescue-notice')`))
ok(
  'an unreadable save is kept across reloads, a second one beside it, both cleared only by Dismiss',
)

// editable bank: pick, hear, count, persist, restore; and the flasher refuses a firmware without the header
{
  await open(null)
  await cdp('Page.navigate', { url: `${ORIGIN}/system#admin` })
  await until('the bank panel', () =>
    js(`document.querySelectorAll('.bank-slot').length || null`),
  )
  await unfold()
  const slots = await js(
    `[...document.querySelectorAll('.bank-slot .pos')].map((s) => s.textContent)`,
  )
  assert.deepEqual(
    slots,
    Array.from({ length: slots.length }, (_, i) => String(i + 1)),
    'positions numbered 1..N in order',
  )
  assert.equal(slots.length, 42)
  const SLOT = (i) => `document.querySelectorAll('.bank-slot')[${i}]`
  const pick = (i, value) =>
    js(
      `(() => { const s = ${SLOT(i)}.querySelector('select'); Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, 'value').set.call(s, ${JSON.stringify(value)}); s.dispatchEvent(new Event('change', { bubbles: true })) })()`,
    )
  const firstId = await js(`${SLOT(0)}.querySelector('select').value`)
  const factory6 = await js(`${SLOT(6)}.querySelector('select').value`)
  const state = () =>
    js(
      `({ changed: document.querySelectorAll('.bank-slot.changed').length, panel: document.querySelector('.bank .actions .info').textContent, flasher: [...document.querySelectorAll('.flasher .grid .label')].find((l) => l.textContent === 'Bank').nextElementSibling.textContent, blocker: document.querySelector('.flasher:not(.bank) .actions .info')?.textContent ?? '', saved: JSON.parse(localStorage.getItem(${SK.lastState}) ?? '{}').bank })`,
    )
  await pick(6, firstId)
  await until(
    'the change to show',
    async () => (await state()).changed === 1 || null,
  )
  let s = await state()
  assert.equal(s.panel, 'your bank · 42 positions · 1 changed from factory')
  assert.equal(s.flasher, s.panel, 'Flash firmware names the same bank')
  assert.doesNotMatch(
    s.blocker,
    /bank/,
    `the dev firmware carries the header: ${s.blocker}`,
  )
  assert.deepEqual(
    s.saved,
    { size: 42, overrides: { 6: firstId }, name: '', file: '' },
    'saved as one override',
  )
  await click(`${SLOT(6)}.querySelector('button.preview')`)
  await until('the slot ▶ to turn ■', () =>
    js(`${SLOT(6)}.querySelector('button.preview.playing') ? true : null`),
  )
  await reloaded(
    () => cdp('Page.reload'),
    'the bank after a reload',
    `document.querySelectorAll('.bank-slot.changed').length === 1`,
  )
  assert.equal(
    await js(`${SLOT(6)}.querySelector('select').value`),
    firstId,
    'the choice survives a reload',
  )
  const widths = () =>
    js(
      `[...document.querySelectorAll('.bank-slot select')].map((s) => Math.round(s.getBoundingClientRect().width))`,
    )
  assert.equal(
    new Set(await widths()).size,
    1,
    'a changed position keeps the same select width',
  )
  await click(`${SLOT(6)}.querySelector('button.back')`)
  await until('↺ to restore the slot', async () =>
    (await state()).changed === 0 ? true : null,
  )
  assert.equal(await js(`${SLOT(6)}.querySelector('select').value`), factory6)
  // fewer positions: only those rows, the summary says so, and it survives a reload
  const setSize = (n) =>
    js(
      `(() => { const s = document.querySelector('.bank-size select'); Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, 'value').set.call(s, '${n}'); s.dispatchEvent(new Event('change', { bubbles: true })) })()`,
    )
  await setSize(5)
  await until('5 rows', () =>
    js(`document.querySelectorAll('.bank-slot').length === 5 || null`),
  )
  s = await state()
  assert.equal(s.panel, 'your bank · 5 positions · 0 changed from factory')
  assert.equal(s.flasher, s.panel)
  await reloaded(
    () => cdp('Page.reload'),
    'the 5-position bank after a reload',
    `document.querySelectorAll('.bank-slot').length === 5`,
  )
  await setSize(42)
  await until('42 rows', () =>
    js(`document.querySelectorAll('.bank-slot').length === 42 || null`),
  )
  await pick(2, firstId)
  await pick(9, firstId)
  await until('two changes', async () =>
    (await state()).changed === 2 ? true : null,
  )
  // a firmware without the bank header: the flasher says why and does not flash
  const noHeader = join(work, 'no-bank.hex')
  const devHex = readFileSync(
    new URL(
      `../public/firmware/${JSON.parse(readFileSync(new URL('../public/firmware/manifest.json', import.meta.url), 'utf8')).firmwares[0].file}`,
      import.meta.url,
    ),
    'utf8',
  )
  const magicHex = [0, 8, 16, 24]
    .map((sh) => ((BANK_MAGIC >>> sh) & 0xff).toString(16).padStart(2, '0'))
    .join('')
    .toUpperCase()
  // the + on a position: a popup that loads a file or a pasted share link into the library and onto that position
  {
    const POP = `document.querySelector('.bank-add')`
    const libSize = () =>
      js(
        `Object.keys(JSON.parse(localStorage.getItem(${SK.lastState})).library).length`,
      )
    const idOf = (name) =>
      js(
        `Object.values(JSON.parse(localStorage.getItem(${SK.lastState})).library).find((e) => e.name === ${JSON.stringify(name)})?.id ?? null`,
      )
    const notice = () =>
      js(`document.querySelector('.say-notice')?.textContent ?? ''`)
    const openAdd = async (i) => {
      await click(`${SLOT(i)}.querySelector('button.add')`)
      await until(`the popup on position ${i + 1}`, () =>
        js(`${POP}?.textContent.includes('position ${i + 1}') || null`),
      )
      const [l, r, L, R] = await js(
        `[${POP}.getBoundingClientRect().left, ${POP}.getBoundingClientRect().right, document.querySelector('.bank-slots').getBoundingClientRect().left, document.querySelector('.bank-slots').getBoundingClientRect().right]`,
      )
      assert.ok(
        l >= L - 1 && r <= R + 1,
        `popup on position ${i + 1} spills out of the bank (${l}..${r} vs ${L}..${R})`,
      )
    }
    const paste = (text) =>
      js(
        `(() => { const i = ${POP}.querySelector('input[type=text]'); Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(i, ${JSON.stringify(text)}); i.dispatchEvent(new Event('input', { bubbles: true })); return true })()`,
      )
    const submit = () =>
      js(`(${POP}.querySelector('form').requestSubmit(), true)`)
    const before = await js(`${SLOT(9)}.querySelector('select').value`)

    await openAdd(9)
    assert.equal(
      await js(`document.activeElement.placeholder`),
      'Paste a share link',
      'focus goes to the link field',
    )
    assert.equal(
      await js(`${POP}.querySelector('button[type=submit]').disabled`),
      true,
      'Add is off while the field is empty',
    )
    const links = await js(
      `[...${POP}.querySelectorAll('.info a')].map((a) => a.textContent + ' ' + a.href)`,
    )
    assert.deepEqual(
      links.map((l) => l.split(' ')[0]),
      ['.dmp', '.fui', '.tfi', '.vgi'],
      'each format is listed',
    )
    assert.ok(
      links.every((l) =>
        / https:\/\/github\.com\/tildearrow\/furnace\//.test(l),
      ),
      `each format links to its reference: ${links}`,
    )
    await cdp('Input.dispatchKeyEvent', {
      type: 'keyDown',
      key: 'Escape',
      code: 'Escape',
      windowsVirtualKeyCode: 27,
    })
    await until('Esc to close it', () => js(`${POP} ? null : true`))
    assert.equal(
      await js(`${SLOT(9)}.querySelector('select').value`),
      before,
      'Esc leaves the position as it was',
    )
    await openAdd(9)
    await click(`document.querySelector('.bank .info')`)
    await until('a click outside to close it', () => js(`${POP} ? null : true`))
    await openAdd(9)
    await click(`${SLOT(9)}.querySelector('button.add')`)
    await until('the + to toggle it shut', () => js(`${POP} ? null : true`))

    const n0 = await libSize()
    await openAdd(9)
    await paste('https://example.com/?i=2.garbage')
    await submit()
    await until(
      'the bad link to be reported',
      async () => /Not a valid instrument link/.test(await notice()) || null,
    )
    assert.ok(
      await js(`!!${POP}`),
      'a bad link leaves the popup open to fix it',
    )
    assert.equal(
      await js(`${SLOT(9)}.querySelector('select').value`),
      before,
      'a bad link changes nothing',
    )
    assert.equal(await libSize(), n0, 'a bad link adds nothing')

    const lib = FACTORY_SOUNDS
    // altered, so neither matches a factory entry (an identical one would be reused)
    const { name: _n, ...bell } = { ...lib[3], fb: (lib[3].fb + 1) % 8 }
    await paste(`  ${instrumentLinkUrl(`${ORIGIN}/`, 'Pasted Bell', bell)}  `)
    await submit()
    await until(
      'the pasted instrument on position 10',
      async () =>
        ((await idOf('Pasted Bell')) &&
          (await js(`${SLOT(9)}.querySelector('select').value`)) ===
            (await idOf('Pasted Bell'))) ||
        null,
    )
    assert.ok(
      await js(`${POP} ? false : true`),
      'the popup closes once it is placed',
    )
    assert.ok(
      await js(`${SLOT(9)}.classList.contains('changed')`),
      'marked as changed',
    )
    assert.equal(await libSize(), n0 + 1, 'one new library entry')

    await openAdd(10)
    await paste(instrumentLinkUrl(`${ORIGIN}/`, 'Pasted Bell', bell))
    await submit()
    await until(
      'the same link on position 11',
      async () =>
        (await js(`${SLOT(10)}.querySelector('select').value`)) ===
          (await idOf('Pasted Bell')) || null,
    )
    assert.equal(
      await libSize(),
      n0 + 1,
      'the same instrument again reuses its entry',
    )
    assert.equal(
      await notice(),
      'already in your library: Pasted Bell×',
      'a reused instrument is reported as such',
    )

    const setFile = async (path) => {
      const { root } = await cdp('DOM.getDocument')
      const { nodeId } = await cdp('DOM.querySelector', {
        nodeId: root.nodeId,
        selector: '.bank-add input[type=file]',
      })
      await cdp('DOM.setFileInputFiles', { nodeId, files: [path] })
    }
    const { name: _m, ...lead } = { ...lib[20], al: (lib[20].al + 1) % 8 }
    const dmp = join(work, 'File Lead.dmp')
    writeFileSync(dmp, Buffer.from(writeDmp(lead)))
    await openAdd(11)
    assert.equal(
      await js(`${POP}.querySelector('input[type=file]').accept`),
      '.dmp,.fui,.tfi,.vgi',
    )
    await setFile(dmp)
    await until(
      'the file on position 12',
      async () =>
        ((await idOf('File Lead')) &&
          (await js(`${SLOT(11)}.querySelector('select').value`)) ===
            (await idOf('File Lead'))) ||
        null,
    )
    assert.equal(await libSize(), n0 + 2)
    assert.equal(await notice(), 'Imported: File Lead×')

    const broken = join(work, 'broken.tfi')
    writeFileSync(broken, Buffer.from([1, 2, 3]))
    const slot12 = await js(`${SLOT(12)}.querySelector('select').value`)
    await openAdd(12)
    await setFile(broken)
    await until(
      'the broken file to be reported',
      async () =>
        /broken\.tfi: not a valid \.tfi instrument/.test(await notice()) ||
        null,
    )
    assert.equal(
      await js(`${SLOT(12)}.querySelector('select').value`),
      slot12,
      'a broken file changes nothing',
    )
    assert.equal(await libSize(), n0 + 2, 'a broken file adds nothing')
    await click(`${SLOT(12)}.querySelector('button.add')`)
  }

  const lines = devHex.split(/\r?\n/)
  const hit = lines.findIndex((l) =>
    l.toUpperCase().slice(9, -2).includes(magicHex),
  )
  assert.ok(hit >= 0, 'the magic sits inside one record of the dev .hex')
  const rec = lines[hit].toUpperCase()
  const body = rec.slice(1, -2).replace(magicHex, '00000000')
  const bytes = body.match(/../g).map((h) => parseInt(h, 16))
  const cks = ((0x100 - (bytes.reduce((a, b) => a + b, 0) & 0xff)) & 0xff)
    .toString(16)
    .padStart(2, '0')
    .toUpperCase()
  lines[hit] = `:${body}${cks}`
  writeFileSync(noHeader, lines.join('\n'))
  // the ICSP path: over MIDI, "pick a MIDI output" would be the blocker shown first
  await click(
    `document.querySelectorAll('[data-ui="flash-path"] label.path input')[1]`,
  )
  const { root } = await cdp('DOM.getDocument')
  const { nodeId } = await cdp('DOM.querySelector', {
    nodeId: root.nodeId,
    selector: '.flasher label.file input[type=file]',
  })
  await cdp('DOM.setFileInputFiles', { nodeId, files: [noHeader] })
  await until('the flasher to refuse', async () =>
    /instrument bank can't go into this firmware: this firmware has no editable bank/.test(
      (await state()).blocker,
    )
      ? true
      : null,
  )
  assert.equal(
    await js(
      `document.querySelector('.flasher:not(.bank) .actions button.primary').disabled`,
    ),
    true,
    'Flash firmware is disabled',
  )
  await click(
    `[...document.querySelectorAll('.bank .actions button')].find((b) => b.textContent === 'Restore factory bank')`,
  )
  await until('the factory bank', async () =>
    (await state()).changed === 0 ? true : null,
  )
  s = await state()
  assert.equal(s.panel, 'factory bank')
  await until(
    'the bank blocker to clear: the factory bank flashes into any firmware',
    async () => (/bank/.test((await state()).blocker) ? null : true),
  )
  // every System section folds, and stays folded across a reload
  const PANELS = [
    'bank',
    'firmware',
    'calibration',
    'factory-reset',
    'tuning-check',
    'editor-data',
  ]
  const folded = (which) => PANELS.map((p) => `flasher ${p}:${p !== which}`)
  const shown = () =>
    js(
      `[...document.querySelectorAll('details.flasher')].map((d) => d.className + ':' + (d.querySelector('summary').nextElementSibling.checkVisibility()))`,
    )
  assert.deepEqual(await shown(), folded(null), 'all sections open once opened')
  await click(`document.querySelector('details.bank > summary')`)
  await until('the bank to fold', async () =>
    (await shown())[0] === 'flasher bank:false' ? true : null,
  )
  // the toggle event (and its save) lands a task after the click
  await until('the fold to be saved', () =>
    js(`localStorage.getItem(${SK.bankPanel}) === '0' || null`),
  )
  await reloaded(
    () => cdp('Page.reload'),
    'System after a reload',
    `document.querySelectorAll('details.flasher').length === ${PANELS.length}`,
  )
  assert.equal(
    await js(`localStorage.getItem(${SK.bankPanel})`),
    '0',
    'the fold survives the reload',
  )
  assert.deepEqual(
    await shown(),
    folded('bank'),
    'only the folded section stays folded',
  )
  await click(`document.querySelector('details.bank > summary')`)
  await until('the bank to unfold', async () =>
    (await shown())[0] === 'flasher bank:true' ? true : null,
  )
  ok(
    'bank: 42 positions; + loads a pasted link or a file onto a position (bad ones reported, duplicates reused); the count goes down to 5 and back, kept on reload; a change is marked, counted, saved, heard and kept on reload; ↺ and Restore undo it; a firmware without the header is refused with the reason; sections fold and stay folded',
  )
}

// the tutorial's layout on a phone and a desktop: nothing runs off-screen, every diagram label
// stays legible, numbered badges never straddle a drawn edge, and every lab control can be used
{
  const MIN_TEXT_PX = 12
  const layout = () =>
    js(`(async () => {
      await document.fonts.ready
      for (let i = 0; i < 3; i++) await new Promise(requestAnimationFrame)
      const vw = document.documentElement.clientWidth
      const scrolls = (e) => { for (let p = e.parentElement; p; p = p.parentElement) if (getComputedStyle(p).overflowX !== 'visible') return true; return false }
      const name = (e) => e.tagName.toLowerCase() + (e.id ? '#' + e.id : '') + (typeof e.className === 'string' && e.className ? '.' + e.className.split(' ')[0] : '')
      const offscreen = [...document.body.querySelectorAll('*')].filter((e) => { const r = e.getBoundingClientRect(); return r.width && (r.right > vw + 1 || r.left < -1) && !scrolls(e) }).map(name)
      const texts = [...document.querySelectorAll('svg text')].filter((t) => t.getBoundingClientRect().width)
      const small = texts.map((t) => [t, parseFloat(getComputedStyle(t).fontSize) * Math.hypot(t.getScreenCTM().a, t.getScreenCTM().b)]).filter(([, px]) => px < ${MIN_TEXT_PX} - 0.05).map(([t, px]) => t.textContent.slice(0, 20) + ' ' + px.toFixed(1) + 'px')
      const box = (e) => e.getBoundingClientRect()
      const ring = (e) => { const r = box(e); return [r.left + r.width / 2, r.top + r.height / 2, r.width / 2] }
      const circlesCross = (a, b) => { const [ax, ay, ar] = ring(a), [bx, by, br] = ring(b), d = Math.hypot(ax - bx, ay - by); return d < ar + br && d > Math.abs(ar - br) }
      const clash = (a, b) => (a.tagName === 'circle' && b.tagName === 'circle' ? circlesCross(a, b) : straddles(box(a), box(b)))
      const straddles = (a, b) => { const x = a.left < b.right && b.left < a.right && a.top < b.bottom && b.top < a.bottom; const inside = a.left >= b.left - 0.5 && a.right <= b.right + 0.5 && a.top >= b.top - 0.5 && a.bottom <= b.bottom + 0.5; const around = b.left >= a.left && b.right <= a.right && b.top >= a.top && b.bottom <= a.bottom; return x && !inside && !around }
      const badges = [...document.querySelectorAll('#panel svg a circle')]
      const shapes = [...document.querySelectorAll('#panel svg > rect, #panel svg > circle')]
      const panelHits = badges.flatMap((b) => shapes.filter((s) => clash(b, s)).map((s) => b.parentElement.getAttribute('href') + ' x ' + s.tagName + '@' + Math.round(box(s).left) + ',' + Math.round(box(s).top)))
      const pins = [...document.querySelectorAll('.shot-img .pin')]
      const pinHits = pins.filter((p) => straddles(box(p), box(p.parentElement))).map((p) => 'pin ' + p.textContent)
      const pinPairs = pins.flatMap((p, i) => pins.slice(i + 1).filter((q) => { const a = box(p), b = box(q); return a.left < b.right && b.left < a.right && a.top < b.bottom && b.top < a.bottom }).map((q) => 'pins ' + p.textContent + '/' + q.textContent))
      const overlap = (a, b) => a.left < b.right - 0.5 && b.left < a.right - 0.5 && a.top < b.bottom - 0.5 && b.top < a.bottom - 0.5
      const cells = [...document.querySelectorAll('.mtable .mt-row')].flatMap((row) => { const c = [...row.children].filter((e) => box(e).width); const parts = (e) => [e, ...e.querySelectorAll('*')].filter((x) => box(x).width); return c.flatMap((e) => c.filter((f) => f !== e && parts(e).some((x) => overlap(box(x), box(f)))).map((f) => row.querySelector('.mt-name').textContent.trim() + ': ' + e.className + ' over ' + f.className)) })
      const rows = document.querySelectorAll('.mtable .mt-row').length
      // a box wider than its scroller says so below it; lab numbers use the page language's decimal mark
      const scrollers = [...document.querySelectorAll('main .tbl, main .diagram')].filter((e) => box(e).width && getComputedStyle(e).overflowX === 'auto')
      const unhinted = scrollers.filter((e) => e.scrollWidth > e.clientWidth + 1 && !e.nextElementSibling?.classList.contains('scroll-hint')).map(name)
      const wide = scrollers.filter((e) => e.scrollWidth > e.clientWidth + 1).length
      const es = document.documentElement.lang === 'es', wrongMark = es ? /.{0,12}\\d\\.\\d.{0,8}/g : /.{0,12}\\d,\\d.{0,8}/g
      const points = [...document.querySelectorAll('.lab')].flatMap((l) => (l.innerText.match(wrongMark) ?? []).map((m) => l.id + ': ' + m))
      const tocOpen = document.querySelector('nav.toc .toc-fold').open
      // boxes made to fit a phone never scroll sideways, pins stay on screen, the morph table writes multipliers as ratios
      const fitBoxes = [...document.querySelectorAll('.fits-phone')].filter((e) => box(e).width)
      const fitOver = fitBoxes.filter((e) => e.scrollWidth > e.clientWidth + 1 || box(e).right > vw + 1).map(name)
      const pinsOut = pins.filter((p) => box(p).right > vw + 1 || box(p).left < -1).map((p) => 'pin ' + p.textContent)
      const mulCols = [...document.querySelectorAll('#morph-tbl thead th')].flatMap((th, i) => (/mul/.test(th.textContent) ? [i] : []))
      const mulRaw = [...document.querySelectorAll('#morph-tbl tbody tr')].flatMap((tr) => mulCols.map((i) => tr.children[i]?.textContent ?? '')).filter((t) => !(es ? /^×\\d+(,5)?$/ : /^×\\d+(\\.5)?$/).test(t))
      return { vw, rows, cells, unhinted, wide, scrollers: scrollers.length, points, tocOpen, fits: fitBoxes.length, fitOver, pinsOut, mulCols: mulCols.length, mulRaw, texts: texts.length, badges: badges.length, pins: pins.length, offscreen, small, hits: [...panelHits, ...pinHits, ...pinPairs] }
    })()`)
  const seen = {}
  for (const width of [1400, 390]) {
    await cdp('Emulation.setDeviceMetricsOverride', {
      width,
      height: 900,
      deviceScaleFactor: 1,
      mobile: width < 600,
    })
    await cdp('Page.navigate', { url: `${ORIGIN}/manual-doc.html` })
    await until('the tutorial', () =>
      js(
        `!!document.querySelector('#algos .algo svg') && !!document.querySelector('#lab-diagram text')`,
      ),
    )
    const r = await layout()
    // a desktop window keeps a scrollbar's width for itself
    assert.ok(
      r.vw <= width && r.vw > width - 20,
      `the page is laid out at ${r.vw}px, not ${width}`,
    )
    assert.ok(
      r.texts >= 100 && r.badges === 15 && r.pins === 9,
      `the sweep is not reading the page: ${r.texts} svg texts, ${r.badges} panel badges, ${r.pins} pins`,
    )
    assert.deepEqual(
      r.offscreen,
      [],
      `at ${width}px these run off-screen outside any scroller`,
    )
    assert.deepEqual(
      r.small,
      [],
      `at ${width}px these SVG labels render under ${MIN_TEXT_PX}px`,
    )
    assert.deepEqual(
      r.hits,
      [],
      `at ${width}px these badges straddle an edge or each other`,
    )
    assert.ok(
      r.rows === PLAY_MODE_NAMES.length,
      `play-mode table has ${r.rows} rows, the firmware ${PLAY_MODE_NAMES.length} modes`,
    )
    assert.ok(
      r.scrollers >= 10,
      `only ${r.scrollers} tables and diagrams found`,
    )
    assert.deepEqual(
      r.unhinted,
      [],
      `at ${width}px these scroll sideways with no hint below`,
    )
    assert.deepEqual(
      r.points,
      [],
      `at ${width}px lab text with the other language's decimal mark`,
    )
    assert.equal(
      r.tocOpen,
      width > 860,
      `at ${width}px the index is ${r.tocOpen ? 'open' : 'folded'}`,
    )
    seen[`wide${width}`] = r.wide
    assert.ok(r.fits >= 4, `only ${r.fits} .fits-phone boxes laid out`)
    assert.deepEqual(
      r.fitOver,
      [],
      `at ${width}px these boxes made to fit scroll or run off-screen`,
    )
    assert.deepEqual(
      r.pinsOut,
      [],
      `at ${width}px these screenshot pins are off-screen`,
    )
    assert.equal(r.mulCols, 4, `the morph table shows ${r.mulCols} mul columns`)
    assert.deepEqual(
      r.mulRaw,
      [],
      `at ${width}px morph-table multipliers not written as ×N`,
    )
    assert.deepEqual(
      r.cells,
      [],
      `at ${width}px these play-mode cells cover each other`,
    )
    seen[width] = r.texts
  }
  // every lab button and slider, at phone width (the last one laid out), without a page error
  // one lab per page call: the whole page in one call outlasts the harness's 15 s on a loaded machine
  let used = 0
  const labs = await js(`document.querySelectorAll('.lab').length`)
  for (let l = 0; l < labs; l++)
    used += await js(`(async () => {
      let n = 0
      const lab = document.querySelectorAll('.lab')[${l}]
      for (const b of lab.querySelectorAll('button')) { if (b.closest('.lab-head')) continue; b.click(); n++; await new Promise(requestAnimationFrame) }
      for (const i of lab.querySelectorAll('input[type=range]')) { i.value = i.max; i.dispatchEvent(new Event('input', { bubbles: true })); i.value = i.min; i.dispatchEvent(new Event('input', { bubbles: true })); n++ }
      return n
    })()`)
  assert.ok(used >= 40, `only ${used} lab controls found`)
  const after = await layout()
  assert.deepEqual(
    after.offscreen,
    [],
    'after using the labs, these run off-screen',
  )
  assert.deepEqual(
    after.small,
    [],
    `after using the labs, these SVG labels render under ${MIN_TEXT_PX}px`,
  )
  assert.deepEqual(
    after.points,
    [],
    "after using the labs, lab text with the other language's decimal mark",
  )
  assert.deepEqual(
    after.unhinted,
    [],
    'after using the labs, these scroll with no hint',
  )
  assert.ok(
    seen.wide390 > 0,
    'nothing scrolls sideways at 390 px: the hint check ran on nothing',
  )
  // paper cannot click: printing opens every <details>, and the screen gets its folds back afterwards
  const folds = () =>
    js(`[...document.querySelectorAll('details')].map((d) => d.open)`)
  const before = await folds()
  assert.ok(
    before.length >= 3 && before.includes(false),
    `the print check needs a closed <details>: ${before}`,
  )
  await cdp('Emulation.setEmulatedMedia', { media: 'print' })
  await until(
    'printing opens every <details>',
    async () => (await folds()).every(Boolean) || null,
  )
  await cdp('Emulation.setEmulatedMedia', { media: '' })
  await until(
    'the <details> back to how they were after printing',
    async () =>
      JSON.stringify(await folds()) === JSON.stringify(before) || null,
  )
  await cdp('Emulation.clearDeviceMetricsOverride')
  ok(
    `tutorial: at 390 and 1400 px nothing runs off-screen, boxes made to fit fit, pins on screen, multipliers as ×N, print opens every <details>, ${seen.wide390} wide boxes at 390 px each hinted, lab numbers with the page language's decimal mark, index folded on the phone, ${seen[390]} SVG labels ≥ ${MIN_TEXT_PX}px, 15 badges and 9 pins clear of edges, play-mode cells apart; ${used} lab controls used`,
  )
}

// the X/Y/Z lab holds still while its LFO runs: the readout row and the plot never change height or
// position, and above 1 Hz the readout's text is fixed too (a cycling note flickered ~10 times a second)
{
  const sample = (withText) =>
    js(`(() => { const top = document.getElementById('modlab').getBoundingClientRect().top
      const r = (e) => { const b = e.getBoundingClientRect(); return [Math.round(b.top - top), Math.round(b.height)] }
      const plot = document.getElementById('mod-plot'), read = document.getElementById('mod-read')
      return [...r(read), ...r(plot), ...r(plot.nextElementSibling ?? plot.parentElement.nextElementSibling)].join(',') + (${withText} ? ' ' + read.textContent + ' | ' + document.getElementById('mod-state').textContent : '') })()`)
  const seen = {}
  // 2,6 Hz: the boxes show the sweep, text and all; 0,9 Hz: they follow the instant value, so only the boxes
  const CASES = [
    [1040, 2.6, 'MORPH', 'bright'],
    [1536, 2.6, 'MORPH', 'bright'],
    [1040, 2.6, 'PATCH_CV', 'bright'],
    [1040, 2.6, 'MORPH', 'all'],
    [1536, 2.6, 'PATCH_CV', 'all'],
    [1040, 0.9, 'MORPH', 'bright'],
    [1536, 0.9, 'MORPH', 'bright'],
  ]
  for (const [width, hz, mode, bind] of CASES) {
    await cdp('Emulation.setDeviceMetricsOverride', {
      width,
      height: 900,
      deviceScaleFactor: 1,
      mobile: false,
    })
    await cdp('Page.navigate', { url: `${ORIGIN}/manual-doc.html` })
    await until('the X/Y/Z lab', () =>
      js(`!!document.querySelector('#mod-read .c')`),
    )
    await js(`(async () => {
      document.getElementById('modlab').scrollIntoView({ block: 'start', behavior: 'instant' })
      document.querySelector('#mod-tabs [data-m="${mode}"]').click()
      document.querySelector('#mod-bind [data-b="${bind}"]').click()
      const rate = document.getElementById('mod-rate'); rate.value = ${hz}; rate.dispatchEvent(new Event('input', { bubbles: true }))
      document.querySelector('#mod-att svg').dispatchEvent(new KeyboardEvent('keydown', { key: 'End', bubbles: true }))
      await new Promise((r) => setTimeout(r, 300))
    })()`)
    // a box whose content is wider than it, or a label broken over two lines
    const spill = await js(`(() => {
      const cells = [...document.querySelectorAll('#mod-read .c')]
      const tall = Math.min(...cells.map((c) => c.querySelector('small').getBoundingClientRect().height))
      return [
        ...cells.filter((c) => c.scrollWidth > c.clientWidth + 1).map((c) => 'wide: ' + c.textContent),
        ...cells.filter((c) => c.querySelector('small').getBoundingClientRect().height > tall + 1).map((c) => 'label wraps: ' + c.querySelector('small').textContent),
      ] })()`)
    assert.deepEqual(
      spill,
      [],
      `at ${width}px, ${mode} with ${bind}, the readout boxes don't hold their text`,
    )
    const samples = new Set()
    for (let i = 0; i < 40; i++) {
      samples.add(await sample(hz > 1))
      await sleep(50)
    }
    assert.equal(
      samples.size,
      1,
      `at ${width}px, LFO ${hz} Hz, ${mode} with ${bind}, the X/Y/Z readout or plot changes while the LFO runs: ${[...samples].join(' || ')}`,
    )
    seen[`${width}@${hz} ${mode}/${bind}`] = [...samples][0].split(' ')[0]
  }
  // picking a mode never changes the lab's height
  for (const width of [1040, 1536, 390]) {
    await cdp('Emulation.setDeviceMetricsOverride', {
      width,
      height: 900,
      deviceScaleFactor: 1,
      mobile: width < 500,
    })
    await cdp('Page.navigate', { url: `${ORIGIN}/manual-doc.html` })
    await until('the X/Y/Z lab', () =>
      js(`!!document.querySelector('#mod-read .c')`),
    )
    const heights = await js(`(async () => {
      const out = {}
      for (const m of ['PATCH_CV', 'MORPH', 'OVERRIDE']) {
        document.querySelector('#mod-tabs [data-m="' + m + '"]').click()
        await new Promise((r) => setTimeout(r, 150))
        out[m] = Math.round(document.getElementById('modlab').getBoundingClientRect().height)
      }
      return out
    })()`)
    assert.equal(
      new Set(Object.values(heights)).size,
      1,
      `at ${width}px the X/Y/Z lab changes height with the mode: ${JSON.stringify(heights)}`,
    )
  }
  await cdp('Emulation.clearDeviceMetricsOverride')
  ok(
    `X/Y/Z lab: readout and plot hold still (text too above 1 Hz) in ${CASES.length} cases, and its height holds across modes at 1040, 1536 and 390 px`,
  )
}

// layout geometry, measured: rows share a centre, columns share an edge, controls of a kind share
// a box, nothing scrolls sideways, and toggling a state moves nothing around it
{
  const TOL = 1
  const CONTROL_H = 25
  // page side: returns every violation as a line; "where" says which checks ran on how many items
  const GEOMETRY = `(() => {
    const TOL = ${TOL}, H = ${CONTROL_H}
    const R = (e) => e.getBoundingClientRect()
    const shown = (e) => { const r = R(e); return r.width > 0 && r.height > 0 && getComputedStyle(e).visibility === 'visible' }
    const ink = (e) => { const t = [...e.childNodes].filter((n) => n.nodeType === 3 && n.textContent.trim()); if (!t.length || ['BUTTON', 'SELECT', 'INPUT', 'A'].includes(e.tagName)) return R(e); const g = document.createRange(); g.setStartBefore(t[0]); g.setEndAfter(t.at(-1)); return g.getBoundingClientRect() }
    const mid = (r) => r.top + r.height / 2
    const name = (e) => e.tagName.toLowerCase() + (typeof e.className === 'string' && e.className.trim() ? '.' + e.className.trim().split(/\\s+/)[0] : '') + (e.getAttribute('aria-label') ? '[' + e.getAttribute('aria-label') + ']' : e.textContent.trim() ? ' "' + e.textContent.trim().slice(0, 14) + '"' : '')
    const bad = [], seen = {}
    const count = (k, n = 1) => { seen[k] = (seen[k] || 0) + n }
    const row = (what, els) => { els = els.filter(shown); if (els.length < 2) return; count('rows'); const c = els.map((e) => mid(ink(e))); const s = Math.max(...c) - Math.min(...c); if (s > TOL) bad.push(what + ': centres ' + s.toFixed(1) + 'px apart: ' + els.map((e, i) => name(e) + '@' + c[i].toFixed(1)).join(' ')) }
    const column = (what, els, edge = (e) => ink(e).left) => { els = els.filter(shown); if (els.length < 2) return; count('columns'); const x = els.map(edge); const s = Math.max(...x) - Math.min(...x); if (s > TOL) bad.push(what + ': edges ' + s.toFixed(1) + 'px apart: ' + els.map((e, i) => name(e) + '@' + x[i].toFixed(1)).join(' ')) }
    const box = (what, els, w, h) => { for (const e of els.filter(shown)) { count('boxes'); const r = R(e); if ((w !== undefined && Math.abs(r.width - w) > 0.5) || Math.abs(r.height - h) > 0.5) bad.push(what + ': ' + name(e) + ' is ' + r.width.toFixed(1) + 'x' + r.height.toFixed(1) + ', not ' + (w ?? '*') + 'x' + h) } }
    const q = (s, root = document) => [...root.querySelectorAll(s)]
    // Editor
    for (const n of q('nav.section-bar')) row('section bar', q(':scope > span, :scope > span .grip svg, :scope > select, .toolbar button', n))
    for (const c of q('.slider, .dropdown')) { const l = c.querySelector(':scope > label'), k = c.querySelector('select, input'); row('control ' + l.textContent.trim(), [l, k]) }
    for (const s of q('.slider')) { count('values'); const i = R(s.querySelector('input')), v = ink(s.querySelector('span')); const d = v.left + v.width / 2 - (i.left + i.width / 2); if (Math.abs(d) > TOL) bad.push('slider ' + s.querySelector('label').textContent.trim() + ': value text ' + d.toFixed(1) + 'px off its track centre') }
    column('section titles and subheads', [...q('section.panel nav.section-bar > span:first-child'), ...q('section.panel h4.subhead')])
    column('gaps from a label to its control', q('.slider > label, .dropdown > label'), (l) => R(l.parentElement.querySelector('select, input')).left - ink(l).right)
    for (const b of q('.instruments-matrix td.scene button')) { count('scene letters'); const g = document.createRange(); g.selectNodeContents(b); const t = g.getBoundingClientRect(), c = R(b.closest('td')), d = t.left + t.width / 2 - (c.left + c.width / 2); if (Math.abs(d) > TOL) bad.push('scene letter ' + b.textContent + ' is ' + d.toFixed(1) + 'px off its column centre') }
    for (const a of q('.algo-picked').filter(shown)) {
      count('algorithm')
      const r = R(a), s = q('.channel-strip .slider input').map(R), e = q('.channel .four-cols > .col:last-child .slider input').map(R)
      const off = [r.top - Math.min(...s.map((x) => x.top)), r.height - 93, r.right - e[0].right]
      if (off.some((d) => Math.abs(d) > TOL)) bad.push('the algorithm does not line up with the sliders around it: top, height, right off by ' + off.map((d) => d.toFixed(1)))
    }
    column('Patch and Instrument pickers', q('nav.section-bar > select'))
    for (const a of q('.modulation .axis')) column('bind row under its picker', [a.querySelector('.dropdown select'), a.querySelector('.bind-row')], (e) => R(e).left)
    box('toolbar action', q('.toolbar button:not(.text):not(.x-button)'), H, H)
    box('picker', q('.slider input, .dropdown select, nav.section-bar > select, nav.midi .field select'), undefined, H)
    // header: 56px, one centre line, areas centred on the page column, nothing wraps or spills
    for (const h of q('.app-header')) {
      count('headers')
      const hr = R(h), text = (e) => { const g = document.createRange(); g.selectNodeContents(e); return g.getClientRects() }
      if (Math.abs(hr.height - 56) > 0.5) bad.push('header is ' + hr.height.toFixed(1) + 'px tall, not 56')
      const items = q('.brand, .admin-badge, nav.view-tabs a, .more-menu > button, .lang-switch', h).filter(shown)
      const c = items.map((e) => mid(e.tagName === 'A' ? text(e)[0] : R(e))), spread = Math.max(...c) - Math.min(...c)
      if (spread > TOL) bad.push('header: centres ' + spread.toFixed(1) + 'px apart: ' + items.map((e, i) => name(e) + '@' + c[i].toFixed(1)).join(' '))
      const nav = R(h.querySelector('nav.view-tabs')), off = nav.left + nav.width / 2 - (hr.left + hr.width / 2)
      if (Math.abs(off) > TOL) bad.push('header areas ' + off.toFixed(1) + 'px off centre')
      for (const a of q('a', h).filter(shown)) if (text(a).length !== 1) bad.push('header link wraps: ' + name(a))
      for (const e of items) { const r = R(e); if (r.left < hr.left - TOL || r.right > hr.right + TOL) bad.push('spills out of the header: ' + name(e)) }
    }
    // instrument browser
    for (const n of q('#browser > nav, #patch-library > nav')) row('browser header', q('.field select, :scope > button, .browser-tabs a, .paste-link > *, .toolbar button', n))
    for (const n of q('#browser nav.instrument-entry, #patch-library nav.instrument-entry')) row('browser entry', [n.querySelector('a'), ...q('.toolbar button', n)])
    box('browser controls', q('#browser > nav select, #browser > nav input, #browser > nav .text, #patch-library > nav .text'), undefined, 30)
    // System
    for (const s of q('.bank-slot')) row('bank position', q(':scope > .pos, :scope > select, :scope > button', s))
    box('bank action', q('.bank-slot > button'), H, H)
    box('System control', q('.system-page select, .system-page button:not(.bank-slot > button), .system-page label.file'), undefined, H)
    for (const i of q('.led-item')) row('LED legend', [...q('.led-dot', i), i])
    column('System labels', [...q('.system-midi > .label'), ...q('details.flasher[open] .grid > .label'), ...q('details.flasher[open] .bank-size > .label')], (e) => R(e).left)
    column('System values', [...q('.system-midi > .label + *'), ...q('details.flasher[open] .grid > .label + *'), ...q('details.flasher[open] .bank-size > .label + *'), ...q('details.flasher[open] .actions > :first-child:not(.bank .actions > *)')], (e) => R(e).left)
    // nothing scrolls sideways
    const sideways = [document.documentElement, ...q('#app *, .modal *')].filter((e) => shown(e) && getComputedStyle(e).overflowX !== 'visible' && getComputedStyle(e).textOverflow !== 'ellipsis' && !['SELECT', 'INPUT', 'TEXTAREA'].includes(e.tagName) && e.scrollWidth > e.clientWidth + TOL)
    count('scrollers', q('#app *, .modal *').filter((e) => getComputedStyle(e).overflowX !== 'visible').length)
    for (const e of sideways) bad.push('scrolls sideways: ' + name(e) + ' ' + e.scrollWidth + ' > ' + e.clientWidth)
    return { bad, seen }
  })()`
  // every box inside a scope, relative to the scope: what a state change must leave alone
  const boxes = (scope, inner) =>
    js(
      `(() => { const s = ${scope}, o = R => [Math.round(R.left - s.getBoundingClientRect().left), Math.round(R.top - s.getBoundingClientRect().top), Math.round(R.width), Math.round(R.height)].join(','); return [o(s.getBoundingClientRect()), ...[...s.querySelectorAll(${JSON.stringify(inner)})].map((e) => e.tagName + ' ' + o(e.getBoundingClientRect()))] })()`,
    )
  const still = async (what, scope, inner, act) => {
    const before = await boxes(scope, inner)
    await act()
    await sleep(300)
    assert.deepEqual(await boxes(scope, inner), before, `${what} moves things`)
  }
  const measure = async (where) => {
    const r = await js(GEOMETRY)
    assert.deepEqual(r.bad, [], `${where}: layout off by more than ${TOL}px`)
    return r.seen
  }
  const tally = {}
  const WIDTHS = [1400, 1100]
  for (const width of WIDTHS) {
    await cdp('Emulation.setDeviceMetricsOverride', {
      width,
      height: 900,
      deviceScaleFactor: 1,
      mobile: false,
    })
    await open(null)
    const seen = [await measure(`editor at ${width}`)]
    await click(
      `document.querySelectorAll('.instruments-matrix td.cell')[1]`,
      8,
    )
    seen.push(await measure(`two cells selected at ${width}`))
    await click(`document.querySelectorAll('.instruments-matrix td.cell')[2]`)
    await click(`document.querySelector('button[title="${TITLE.browse}"]')`)
    await until('the browser', () =>
      js(`!!document.querySelector('#browser .instrument-entry')`),
    )
    seen.push(await measure(`instrument browser at ${width}`))
    await click(`document.querySelector('#browser button[title="Close"]')`)
    await openLibrary(PATCH_LIB)
    seen.push(await measure(`patch library at ${width}`))
    await closeLibrary(PATCH_LIB)
    await toView('System')
    await until('the System sections', () =>
      js(`document.querySelectorAll('details.flasher').length || null`),
    )
    seen.push(await measure(`System, folded, at ${width}`))
    await unfold()
    seen.push(await measure(`System, open, at ${width}`))
    await toView('Editor')
    for (const s of seen)
      for (const [k, n] of Object.entries(s)) tally[k] = (tally[k] || 0) + n
  }
  // a sweep that reads nothing passes: each kind of check ran as often as it did when written
  for (const [k, min] of Object.entries({
    rows: 614,
    headers: 12,
    columns: 34,
    boxes: 1080,
    values: 490,
    scrollers: 2000,
  }))
    assert.ok(
      (tally[k] ?? 0) >= min,
      `geometry: only ${tally[k] ?? 0} ${k} measured, expected >= ${min}: a selector stopped matching`,
    )
  // states that must not move anything: ▶ and ⟳, one cell or two, a sounding preview
  const bar = `document.querySelector('section.instrument nav.section-bar')`
  for (const hold of ['note', 'arpeggio', 'arpeggio'])
    await still(
      `pressing ${hold}`,
      bar,
      'select, .toolbar button, .cell-ref',
      () =>
        click(
          `document.querySelector('section.instrument button[aria-label="${hold}"]')`,
        ),
    )
  await still(
    'selecting a second cell',
    bar,
    ':scope > select, .toolbar button',
    () =>
      click(`document.querySelectorAll('.instruments-matrix td.cell')[1]`, 8),
  )
  await click(`document.querySelectorAll('.instruments-matrix td.cell')[4]`)
  await click(`document.querySelector('button[title="${TITLE.browse}"]')`)
  const entry = `document.querySelector('#browser nav.instrument-entry')`
  for (const n of [1, 2])
    await still(`the browser's ▶ (${n})`, entry, 'a, button', () =>
      click(`${entry}.querySelector('button.preview')`),
    )
  await click(`document.querySelector('#browser button[title="Close"]')`)
  await toView('System')
  await unfold()
  const slot = `document.querySelector('.bank-slot')`
  for (const n of [1, 2])
    await still(`the bank's ▶ (${n})`, slot, ':scope > *', () =>
      click(`${slot}.querySelector('button.preview')`),
    )
  await toView('Editor')
  await cdp('Emulation.clearDeviceMetricsOverride')
  ok(
    `geometry at ${WIDTHS.join(' and ')} px, Editor, two cells, browser and System folded/open: ${tally.rows} rows share a centre, ${tally.columns} columns an edge, ${tally.boxes} controls their ${CONTROL_H}px box, ${tally.values} slider values sit on their track, nothing scrolls sideways; ▶, ⟳, a second cell and the previews move nothing`,
  )
}

// the admin Monitor, with no serial attached: every panel mounts and waits
{
  await cdp('Page.navigate', { url: `${ORIGIN}/#admin` })
  await until('the Monitor tab', () =>
    js(
      `[...document.querySelectorAll('.app-header a[data-view]')].some((a) => a.textContent === 'Monitor') || null`,
    ),
  )
  await toView('Monitor')
  await until('the Monitor', () =>
    js(`!!document.querySelector('.monitor nav.monitor-bar') || null`),
  )
  const m = await js(`(() => {
    const root = document.querySelector('.monitor')
    const all = (s) => [...root.querySelectorAll(s)]
    return {
      visible: getComputedStyle(root).display !== 'none',
      bar: all('nav.monitor-bar button').map((b) => b.textContent),
      status: root.querySelector('nav.monitor-bar .status').textContent,
      voices: all('.voices .cells .cell').map((c) => c.textContent),
      patch: all('.patch-live .pch.empty').length,
      charts: all('.chart').map((c) => [c.querySelector('h5').textContent, c.querySelectorAll('canvas').length, c.querySelectorAll('.legend > span').length, c.querySelectorAll('.stats > span').length]),
      live: root.querySelector('.live').textContent,
      stimuli: !!root.querySelector('.stimuli'),
      checklist: !!root.querySelector('.checklist'),
      log: root.querySelector('.event-log').textContent,
    }
  })()`)
  assert.ok(m.visible, 'the Monitor view is hidden')
  assert.deepEqual(
    m.bar,
    ['Connect serial', 'Telemetry OFF', 'Calibrate module'],
    'monitor bar buttons',
  )
  assert.equal(m.status, '○ disconnected')
  assert.deepEqual(
    m.voices,
    ['0—', '1—', '2—', '3—', '4—', '5—'],
    'six empty voice cells',
  )
  assert.equal(m.patch, 6, 'six empty live-patch rows')
  assert.ok(
    m.charts.length >= 4 &&
      m.charts.every(
        ([, canvas, legend, stats]) =>
          canvas === 1 && legend > 0 && legend === stats,
      ),
    `each chart has a canvas and one legend chip and stat per series: ${JSON.stringify(m.charts)}`,
  )
  assert.match(m.live, /waiting for telemetry/)
  assert.ok(m.stimuli && m.checklist, 'stimuli and checklist panels mount')
  assert.match(m.log, /event log empty/)
  ok(
    `monitor: ${m.charts.length} charts, 6 voices, 6 patch rows, live values, stimuli, checklist and log mount with no serial`,
  )
}

// the Monitor over a faked bridge port: keyframes in, exact values on screen, a jack change logged, then a clean disconnect
{
  const fake = await cdp('Page.addScriptToEvaluateOnNewDocument', {
    source: `(() => {
      let feed = null
      const port = {
        readable: null,
        writable: new WritableStream({ write() {} }),
        getInfo: () => ({ usbVendorId: 0x2341 }),
        async open() { port.readable = new ReadableStream({ start(c) { feed = c } }) },
        async close() { port.readable = null },
        async setSignals() {},
      }
      window.__serial = { feed: (bytes) => feed.enqueue(Uint8Array.from(bytes)), opened: () => !!feed }
      Object.defineProperty(navigator, 'serial', {
        value: { getPorts: async () => [port], requestPort: async () => port },
      })
    })()`,
  })
  // a hash-only change would keep the page, and with it the real navigator.serial
  await toBlank(cdp)
  await cdp('Page.navigate', { url: `${ORIGIN}/#admin` })
  await until('the Monitor tab', () =>
    js(
      `[...document.querySelectorAll('.app-header a[data-view]')].some((a) => a.textContent === 'Monitor') || null`,
    ),
  )
  await toView('Monitor')
  const bar = `document.querySelector('.monitor nav.monitor-bar')`
  await click(
    `[...${bar}.querySelectorAll('button')].find((b) => b.textContent === 'Connect serial')`,
  )
  await until('the faked port open', () =>
    js('window.__serial.opened() || null'),
  )
  const tail = {
    pitchRest: 62,
    ledBright: 200,
    bindMask: 0,
    rawX: 1,
    rawY: 2,
    rawZ: 3,
    stackFree: 210,
    fwMajor: 2,
    fwMinor: 5,
  }
  const send = (over) =>
    js(
      `window.__serial.feed(${JSON.stringify([...telemetryFrame('K', keyPayload({ ...tail, ...over }))])})`,
    )
  const rows = () =>
    js(
      `Object.fromEntries([...document.querySelectorAll('.monitor .live .row')].map((r) => [r.querySelector('.k').textContent, r.querySelector('.v').textContent]))`,
    )
  await send({})
  await until(
    'the keyframe on screen',
    async () => (await rows())['loop / drops'] || null,
  )
  const r = await rows()
  assert.equal(r['loop / drops'], '1127/s / 2', 'loopRate 1127, dropCount 2')
  assert.equal(r.K, '41')
  assert.equal(r['mod wxyz'], '-128,0,12,-18')
  assert.equal(r['tu / tr'], '64 / 63')
  assert.equal(r['TL0 / TL3'], '28 / 15')
  assert.match(
    r['note / mode'],
    /\(45\) \[MONO\] Q:/,
    'note 45, MONO, quantized',
  )
  assert.match(r.X, /\(135\)\*$/, 'X 135, jack in')
  assert.match(r.Y, /\(134\)\.$/, 'Y 134, no jack')
  assert.match(r.firmware, /^v2\.5/)
  assert.equal(
    await js(`${bar}.querySelector('.status').textContent`),
    '● connected 38400',
  )
  // two values in one pixel column, then drawn: the charts' column spread and window min/max
  await js(
    `window.__serial.feed(${JSON.stringify([
      ...telemetryFrame(
        'K',
        keyPayload({ ...tail, pitchRaw: 100, cv: 200, k: -60 }),
      ),
      ...telemetryFrame(
        'K',
        keyPayload({ ...tail, pitchRaw: 900, cv: 1300, k: 90 }),
      ),
    ])})`,
  )
  await js(
    'new Promise((r) => setTimeout(() => { let n = 6; const f = () => (--n ? requestAnimationFrame(f) : r()); requestAnimationFrame(f) }, 100))',
  )
  await send({ jackFlags: 0b111 })
  await until('Y and Z jacks in', async () => {
    const n = await rows()
    return (n.Y?.endsWith('*') && n.Z?.endsWith('*')) || null
  })
  const logText = () =>
    js(`document.querySelector('.monitor .event-log').textContent`)
  // every event kind, as the firmware's encoder wrote it
  const events = firmwareFrames().filter(({ want }) => want.type === 'E')
  assert.deepEqual(
    events.map(({ want }) => [want.kind, want.value]),
    [
      [EVENT_NOTE_ON, 70],
      [EVENT_NOTE_OFF, 70],
      [EVENT_MODE, 6],
      [EVENT_INSTRUMENT, (2 << EVENT_SLOT_SHIFT) | 17],
      [EVENT_RESTORE, 1],
    ],
    'the fixture events the log lines below expect',
  )
  // identity frames (the firmware's, a variant, one off the grammar) ahead of the events in one chunk
  const identity = [
    ...firmwareFrames()
      .filter(({ want }) => want.type === 'I')
      .map(({ bytes }) => bytes),
    telemetryFrame('I', ascii('2.8-scene-p4')),
    telemetryFrame('I', ascii('2.8-Scene')),
  ]
  assert.ok(identity.length > 2, 'the fixture carries identity frames')
  await js(
    `window.__serial.feed(${JSON.stringify(
      [...identity, ...events.map(({ bytes }) => bytes)].flatMap((b) => [...b]),
    )})`,
  )
  await until(
    'the restore event in the log',
    async () => (await logText()).includes('restored from EEPROM') || null,
  )
  await click(
    `[...${bar}.querySelectorAll('button')].find((b) => b.textContent === 'Disconnect')`,
  )
  await until('the Monitor back to disconnected', () =>
    js(
      `${bar}.querySelector('.status').textContent === '○ disconnected' || null`,
    ),
  )
  await until(
    'the disconnect in the log',
    async () =>
      (await logText()).includes('--- serial disconnected ---') || null,
  )
  assert.deepEqual(
    (await logText()).split('·').filter(Boolean),
    [
      '--- serial connected (38400 baud) ---',
      '⚠ no MIDI output selected — telemetry stays OFF (the toggle needs it). Pick one in the Editor tab, then reconnect.',
      'mode → [MONO]',
      'Y connected',
      'Z connected',
      'event noteOn 70',
      'event noteOff 70',
      'event modeChange → [POLY]',
      `instrument ${FACTORY_JSON[16].name} (17) → scene C`,
      'scene B restored from EEPROM',
      '--- serial disconnected ---',
    ],
    'the event log, in order',
  )
  assert.match(
    await js(`document.querySelector('.monitor .live').textContent`),
    /waiting for telemetry/,
    'no stale values once disconnected',
  )
  await cdp('Page.removeScriptToEvaluateOnNewDocument', {
    identifier: fake.identifier,
  })
  ok(
    `monitor over a faked serial port: a v6 keyframe shows loop 1127/s, K 41, mods, tuning, TL, note 45 MONO and fw v2.5; two more jacks show; the firmware's ${events.length} encoded events log as text behind ${identity.length} identity frames; Disconnect clears the panel`,
  )
}

// the Monitor with a MIDI Out: Sine patch and the calibration wizard's capture reach the module
{
  const fake = await cdp('Page.addScriptToEvaluateOnNewDocument', {
    source: `(() => {
      window.__sent = []
      const out = { id: 'mout', name: 'Monitor Out', state: 'connected', connection: 'open', type: 'output', send(d) { window.__sent.push(Array.from(d)) }, open: async () => out, close: async () => out, addEventListener() {}, removeEventListener() {} }
      const ma = { inputs: new Map(), outputs: new Map([['mout', out]]), sysexEnabled: true, onstatechange: null, addEventListener() {}, removeEventListener() {} }
      navigator.requestMIDIAccess = async () => ma
      let feed = null
      const port = {
        readable: null,
        writable: new WritableStream({ write() {} }),
        getInfo: () => ({ usbVendorId: 0x2341 }),
        async open() { port.readable = new ReadableStream({ start(c) { feed = c } }) },
        async close() { port.readable = null },
        async setSignals() {},
      }
      window.__serial = { opened: () => !!feed }
      Object.defineProperty(navigator, 'serial', {
        value: { getPorts: async () => [port], requestPort: async () => port },
      })
    })()`,
  })
  await toBlank(cdp)
  await cdp('Page.navigate', { url: `${ORIGIN}/#admin` })
  const monitorTab = `[...document.querySelectorAll('.app-header a[data-view]')].some((a) => a.textContent === 'Monitor') || null`
  await until('the Monitor tab', () => js(monitorTab))
  await js(
    `localStorage.setItem(${JSON.stringify(STORAGE_KEY.midiOutId)}, 'mout')`,
  )
  await reloaded(
    () => cdp('Page.reload'),
    'the editor with the fake MIDI Out',
    monitorTab,
  )
  await toView('Monitor')
  const button = (txt) =>
    `[...document.querySelectorAll('.monitor button')].find((b) => b.textContent.trim() === ${JSON.stringify(txt)})`
  await until('Sine patch enabled', () =>
    js(`${button('Sine patch')}?.disabled === false || null`),
  )
  const sentBy = async (selector) => {
    await drainWire(js, 'window.__sent.length', {
      what: 'before a click',
      sends: false,
    })
    await js('window.__sent = []')
    await click(selector)
    await drainWire(js, 'window.__sent.length', { what: selector, sends: true })
    return js('window.__sent')
  }
  const sine = await sentBy(button('Sine patch'))
  const has = ([ch, cc, v]) =>
    sine.some((s) => JSON.stringify(s) === JSON.stringify([0xb0 | ch, cc, v]))
  for (const [what, m] of [
    ['AL 7, four carriers', paramMessage('al', 0, 0, 0, 7)],
    [
      'operator 1 at the concert MUL',
      paramMessage('mul', 0, 0, 0, CONCERT_MUL),
    ],
    ['operators 2-4 silent', paramMessage('tl', 0, 0, 3, 127)],
    ['no LFO amplitude depth', paramMessage('ams', 0, 0, 0, 0)],
  ])
    assert.ok(has(m), `Sine patch sends ${what}: ${JSON.stringify(sine)}`)
  assert.deepEqual(
    sine.slice(-5),
    [
      ...[0, 1, 2, 3].map((sid) => {
        const [ch, cc, v] = paramMessage('lfo', sid, 0, 0, 0)
        return [0xb0 | ch, cc, v]
      }),
      [0xb0, MOD_W_CC, SCENE_W_CC[0]],
    ],
    'then the LFO of every scene off and W on scene A',
  )
  // held until pressed again: then every CC it changed goes back at the editor's value, then the CRC
  const synced = (st) =>
    new Map(
      buildStateMessages(st).map(([ch, cc, v]) => [`${0xb0 | ch}:${cc}`, v]),
    )
  const editor = synced(
    JSON.parse(await js(`localStorage.getItem(${SK.lastState})`)),
  )
  for (const [name, on] of [
    ['Sine patch', sine],
    ['Clean state', await sentBy(button('Clean state'))],
  ]) {
    const back = await sentBy(button(`◼ ${name}`))
    const last = new Map(back.map(([s, cc, v]) => [`${s}:${cc}`, v]))
    const notBack = on.filter(
      ([s, cc]) =>
        cc !== MOD_W_CC && last.get(`${s}:${cc}`) !== editor.get(`${s}:${cc}`),
    )
    assert.deepEqual(
      [
        notBack,
        back.filter(
          ([s, cc]) =>
            s === (0xb0 | COMMANDS_CHANNEL) &&
            cc === MidiCommands.SEND_CRC32_CHUNK,
        ).length,
      ],
      [[], 8],
      `${name} switched off: what it sent goes back at the editor's value, then the CRC`,
    )
  }
  await click(
    `[...document.querySelectorAll('.monitor nav.monitor-bar button')].find((b) => b.textContent === 'Connect serial')`,
  )
  await until('the faked port open', () =>
    js('window.__serial.opened() || null'),
  )
  await until('Calibrate module enabled', () =>
    js(`${button('Calibrate module')}?.disabled === false || null`),
  )
  await click(button('Calibrate module'))
  await until('the wizard', () => js(`!!${button('Next ▶')} || null`))
  await click(button('Next ▶'))
  await until('the capture step', () =>
    js(`${button('▶ Capture rest')}?.disabled === false || null`),
  )
  const capture = await sentBy(button('▶ Capture rest'))
  assert.deepEqual(
    capture,
    [
      [
        0xb0 | COMMANDS_CHANNEL,
        MidiCommands.SET_CALIBRATION_STEP,
        CAPTURE_RESTS_VALUE,
      ],
    ],
    'Capture rest sends the capture command, once',
  )
  const logged = `CC${MidiCommands.SET_CALIBRATION_STEP} val ${CAPTURE_RESTS_VALUE} sent (capture rests)`
  await until(
    'the capture in the log',
    async () =>
      (
        await js(`document.querySelector('.monitor .event-log').textContent`)
      ).includes(logged) || null,
  )
  assert.equal(
    await js(`${button('▶ Capture rest')}.disabled`),
    true,
    'one capture per visit to the step',
  )
  // Reset to factory writes the settings whole: only what a sync of the state it leaves would send
  await toView('Editor')
  await js(
    `(() => { const s = [...document.querySelectorAll('.dropdown')].find((d) => d.querySelector('label').textContent === 'pm').querySelector('select'); Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, 'value').set.call(s, '${PLAY_MODE_NAMES.indexOf('SEQ')}'); s.dispatchEvent(new Event('change', { bubbles: true })) })()`,
  )
  const offStep = `document.querySelector('.seq .seq-cell:not(.seq-header):not(.step-on)')`
  await until('a step off in the sequencer', () => js(`!!${offStep} || null`))
  await js(`${offStep}.click()`)
  await toView('System')
  const reset = `document.querySelector('details.flasher.factory-reset')`
  await until('the reset panel', () => js(`!!${reset} || null`))
  await js(
    `(() => { const d = ${reset}; d.open = true; d.querySelector('input[type=checkbox]').click() })()`,
  )
  const resetSent = await sentBy(
    `document.querySelector('button[data-ui="factory-reset-midi"]')`,
  )
  const after = synced(
    JSON.parse(await js(`localStorage.getItem(${SK.lastState})`)),
  )
  const stray = resetSent.filter(
    ([s, cc, v]) =>
      s !== (0xb0 | COMMANDS_CHANNEL) &&
      cc !== MOD_W_CC &&
      after.get(`${s}:${cc}`) !== v,
  )
  assert.deepEqual(
    [stray, resetSent.length > 100],
    [[], true],
    'Reset to factory: nothing a sync of the state it leaves would not send',
  )
  await toView('Monitor')
  await cdp('Page.removeScriptToEvaluateOnNewDocument', {
    identifier: fake.identifier,
  })
  ok(
    `monitor with a MIDI Out: Sine patch sends ${sine.length} messages (AL 7, concert MUL, three silent operators, W on A, LFO off); the wizard's Capture rest sends one command and logs "${logged}"`,
  )
}

// the tutorial's labs: every preset and state sounds at the same level, through the worklet the page plays
{
  const sw = readFileSync(join(outDir, 'sw.js'), 'utf8')
  const { modules, styles, fetched } = manualSources()
  const unCached = [...modules.keys(), ...styles.keys(), ...fetched]
    .map((f) => relative(join(MANUAL_DIR, '..'), f))
    .filter((f) => !sw.includes(`"${f}"`))
  assert.deepEqual(
    unCached,
    [],
    `the PWA does not precache, so /manual offline lacks: ${unCached}`,
  )
  // whatever a stylesheet pulls by url() (the fonts) must be precached too, or offline it falls back
  const cssFiles = [
    ...readdirSync(join(outDir, 'assets'))
      .filter((f) => f.endsWith('.css'))
      .map((f) => join(outDir, 'assets', f)),
    join(outDir, 'manual-doc', 'manual.css'),
  ]
  const pulled = [
    ...new Set(
      cssFiles.flatMap((f) =>
        [...readFileSync(f, 'utf8').matchAll(/url\(["']?\/([^"')]+)/g)].map(
          (m) => m[1],
        ),
      ),
    ),
  ]
  assert.deepEqual(
    [
      'fonts/inconsolata-400.woff2',
      'fonts/inconsolata-700.woff2',
      'fonts/jetbrains-mono.woff2',
      'fonts/rubik-400.woff2',
    ].filter((f) => !pulled.includes(f)),
    [],
    `the stylesheets do not pull every self-hosted font by url(): ${pulled}`,
  )
  // a stylesheet from another host is not precached: offline the page loses it
  const remoteSheets = readdirSync(outDir)
    .filter((f) => f.endsWith('.html'))
    .flatMap((f) =>
      [
        ...readFileSync(join(outDir, f), 'utf8').matchAll(
          /<link\b[^>]*href="(https?:[^"]+)"[^>]*>/g,
        ),
      ]
        .filter((m) => /stylesheet|preconnect/.test(m[0]))
        .map((m) => `${f}: ${m[1]}`),
    )
  assert.deepEqual(remoteSheets, [], 'pages load stylesheets from another host')
  const unCachedCss = pulled.filter((f) => !sw.includes(`"${f}"`))
  assert.deepEqual(
    unCachedCss,
    [],
    `the PWA does not precache what the stylesheets pull: ${unCachedCss}`,
  )

  await cdp('Page.navigate', { url: `${ORIGIN}/manual-doc.html` })
  await until('the tutorial labs', () =>
    js(`!!document.querySelector('#oplab #op-sliders input') || null`),
  )
  assert.ok(
    await js(
      `document.fonts.ready.then(() => document.fonts.check('16px Rubik') && [...document.fonts].some((f) => f.family.replace(/"/g, '') === 'Rubik' && f.status === 'loaded'))`,
    ),
    'the tutorial panel drawing letters in the self-hosted Rubik',
  )
  const consoleErrors = []
  ws.addEventListener('message', (m) => {
    const d = JSON.parse(m.data)
    if (
      d.method === 'Runtime.consoleAPICalled' &&
      ['error', 'warning'].includes(d.params.type)
    )
      consoleErrors.push(
        d.params.args.map((a) => a.value ?? a.description).join(' '),
      )
  })
  await cdp('Runtime.enable')
  // render what audio.js would send a lab now, offline through the page's own worklet at 48 kHz, and meter it
  // one scene per evaluate: a lab with 18 scenes takes ~11 s to render, past one call's 15 s under load
  await js(`window.labScenes = async (id) => {
    const lab = (await import('/manual-doc/audio.js')).LABS.get(id)
    window.__scenes = lab.measure?.() ?? [lab.scene()]
    return window.__scenes.length
  }`)
  await js(`window.labSceneLevel = async (id, k) => {
    const a = await import('/manual-doc/audio.js'), Y = await import('/manual-doc/ym2612.js')
    const { gain } = a.messageFor(a.LABS.get(id)), scene = window.__scenes[k]
    const secs = (scene.seconds ?? scene.loop ?? 0.8) + 0.05
    const ctx = new OfflineAudioContext(1, Math.round(48000 * secs), 48000)
    await ctx.audioWorklet.addModule(a.WORKLET)
    const node = new AudioWorkletNode(ctx, 'chip', { outputChannelCount: [1], processorOptions: { module: await a.wasmModule } })
    node.connect(ctx.destination)
    // posted after rendering starts, or the message lands once it is over and the meter reads silence
    ctx.suspend(0.01).then(() => { node.port.postMessage({ scene, gain, retrigger: true }); ctx.resume() })
    return Y.momentaryMax((await ctx.startRendering()).getChannelData(0), 48000)
  }`)
  const labLevel = async (id) => {
    const n = await js(`labScenes(${JSON.stringify(id)})`)
    assert.ok(n > 0, `${id}: no scene to meter`)
    let worst = -Infinity
    for (let k = 0; k < n; k++)
      worst = Math.max(
        worst,
        await js(`labSceneLevel(${JSON.stringify(id)}, ${k})`),
      )
    return worst
  }
  // the voices lab plays by writes sent after its scene (keys, pitches): silent before them, sounding after
  const [beforeKeys, afterKeys] = await js(`(async () => {
    const a = await import('/manual-doc/audio.js'), Y = await import('/manual-doc/ym2612.js')
    const lab = a.LABS.get('modeslab'), scene = lab.scene(), keys = lab.measure()[0].writes.slice(scene.writes.length)
    const ctx = new OfflineAudioContext(1, 48000 * 1.4, 48000)
    await ctx.audioWorklet.addModule(a.WORKLET)
    const node = new AudioWorkletNode(ctx, 'chip', { outputChannelCount: [1], processorOptions: { module: await a.wasmModule } })
    node.connect(ctx.destination)
    ctx.suspend(0.01).then(() => { node.port.postMessage({ scene, gain: 1, retrigger: true }); ctx.resume() })
    ctx.suspend(0.6).then(() => { node.port.postMessage({ live: keys, gain: 1 }); ctx.resume() })
    const x = (await ctx.startRendering()).getChannelData(0)
    return [Y.momentaryMax(x.subarray(0, 28000), 48000), Y.momentaryMax(x.subarray(29000), 48000)]
  })()`)
  assert.ok(
    beforeKeys < -45 && afterKeys > -30,
    `voices lab: ${beforeKeys} LUFS before its key writes, ${afterKeys} after`,
  )
  // what the page plays (worklet, 48 kHz) = what the editor's preview renders (chip rate), partial by partial
  const heardVsEditor = await js(`(async () => {
    const a = await import('/manual-doc/audio.js'), Y = await import('/manual-doc/ym2612.js')
    const op = (o) => ({ ar: 31, d1: 0, sl: 0, d2: 0, rr: 8, tl: 0, mul: 1, rs: 0, am: 0, det: 0, ...o })
    const pair = (car, mod, fb, al) => ({ al, fb, fms: 0, ams: 0, operators: [mod, op({ tl: 127 }), car, op({ tl: 127 })] })
    const p = Y.ymPitch(Y.midiToHz(57)), hz = Y.chipHz(p.fnum, p.block), LEAD = 128 / 48000
    const partials = (x, fs, t0) => Array.from({ length: 12 }, (_, k) => {
      const N = Math.round((Math.floor(0.25 * hz) * fs) / hz), s0 = Math.round(t0 * fs)
      let re = 0, im = 0
      for (let i = 0; i < N; i++) { const ph = (2 * Math.PI * (k + 1) * hz * i) / fs; re += x[s0 + i] * Math.cos(ph); im -= x[s0 + i] * Math.sin(ph) }
      return 20 * Math.log10(Math.hypot(re, im) / (N / 2) + 1e-9)
    })
    let worst = 0
    for (const inst of [pair(op({}), op({ tl: 24 }), 0, 4), pair(op({ tl: 127 }), op({}), 7, 7)]) {
      const scene = { writes: [...Y.channelWrites(inst, 0), ...Y.pitchWrites(0, p.fnum, p.block), Y.keyWrite(0, true)] }
      const ctx = new OfflineAudioContext(1, 48000, 48000)
      await ctx.audioWorklet.addModule(a.WORKLET)
      const node = new AudioWorkletNode(ctx, 'chip', { outputChannelCount: [1], processorOptions: { module: await a.wasmModule } })
      node.connect(ctx.destination)
      ctx.suspend(LEAD).then(() => { node.port.postMessage({ scene, gain: 1, retrigger: true }); ctx.resume() })
      const heard = partials((await ctx.startRendering()).getChannelData(0), 48000, 0.3 + LEAD)
      const editor = partials(a.renderScene(scene, 1), Y.YM_SAMPLE_RATE, 0.3)
      editor.forEach((v, i) => { if (v > -50) worst = Math.max(worst, Math.abs(v - heard[i])) })
    }
    return worst
  })()`)
  assert.ok(
    heardVsEditor < 0.1,
    `the tutorial's worklet departs from the editor's render by ${heardVsEditor} dB`,
  )
  // [lab id, selector of the controls whose every state is metered]
  const PRESETS = [
    ['fmlab', '#fmlab [data-p]'],
    ['algolab', '#algos button'],
    ['envlab', '#envlab [data-e]'],
    ['oplab', '#oplab [data-preset]'],
    ['modlab', '#mod-steps button'],
    ['modeslab', '#mode-tabs button'],
  ]
  const levels = []
  const meter = async (lab, state) => {
    const l = await labLevel(lab)
    levels.push([`${lab} ${state}`, l])
    // LAB_LEVELS=1: each state's level before the gain, and after
    if (process.env.LAB_LEVELS) {
      const g = await js(
        `import('/manual-doc/audio.js').then((a) => a.messageFor(a.LABS.get(${JSON.stringify(lab)})).gain)`,
      )
      console.log(
        `${lab} | ${state} | ${(l - 20 * Math.log10(g)).toFixed(1)} | ${l.toFixed(1)}`,
      )
    }
  }
  for (const [lab, sel] of PRESETS) {
    const n = await js(
      `document.querySelectorAll(${JSON.stringify(sel)}).length`,
    )
    assert.ok(n > 0, `${lab}: nothing matches ${sel}`)
    for (let i = 0; i < n; i++) {
      const name = await js(
        `(() => { const b = document.querySelectorAll(${JSON.stringify(sel)})[${i}]; b.click(); return b.textContent.trim() })()`,
      )
      await meter(lab, name)
    }
  }
  // each press re-renders the lab's sound (~50 ms): PageUp steps 17, so at most 15 presses per position
  for (const v of [0, 42, 85, 170, 255]) {
    const keys = [
      'Home',
      ...Array(Math.floor(v / 17)).fill('PageUp'),
      ...Array(v % 17).fill('ArrowRight'),
    ]
    const at = await js(
      `(() => { const k = document.getElementById('morph-knob'); for (const key of ${JSON.stringify(keys)}) k.dispatchEvent(new KeyboardEvent('keydown', { key })); return +k.getAttribute('aria-valuenow') })()`,
    )
    assert.equal(at, v, `the morph knob reached ${at} by keys, not ${v}`)
    await meter('morphlab', `knob ${v}`)
  }
  for (const m of ['MORPH', 'OVERRIDE']) {
    await js(
      `document.querySelector('#mod-steps button[data-s="2"]').click(); document.querySelector('#mod-tabs [data-m="${m}"]').click()`,
    )
    await meter('modlab', `step 2 in ${m}`)
  }
  for (const id of ['rc-epiano', 'rc-bell', 'rc-arp', 'rc-morph'])
    await meter(id, 'recipe')
  const off = levels.filter(([, l]) => !(Math.abs(l + 15) <= 3))
  assert.deepEqual(
    off,
    [],
    `labs off -15 ±3 LUFS momentary max: ${JSON.stringify(off)}`,
  )
  assert.ok(levels.length >= 40, `only ${levels.length} lab states metered`)
  // a carrier at TL 127 is silence, and the +6 dB cap keeps it silent
  await js(
    `document.querySelector('#oplab [data-preset="pluck"]').click(); document.querySelector('#oplab [data-op="car"]').click()`,
  )
  await js(
    `(() => { const i = [...document.querySelectorAll('#op-sliders label')].find((l) => / · tl /.test(l.textContent)).querySelector('input'); i.value = 127; i.dispatchEvent(new Event('input')) })()`,
  )
  const silent = await labLevel('oplab')
  const silentGain = await js(
    `import('/manual-doc/audio.js').then((a) => a.messageFor(a.LABS.get('oplab')).gain)`,
  )
  // the YM2612's DAC leaks a +-1 LSB square from a keyed, fully attenuated operator (about -49 LUFS)
  assert.ok(
    silent < -45 && silentGain === 1,
    `a carrier at TL 127 plays at ${silent} LUFS with gain ${silentGain}: the floor must not be raised`,
  )
  // every lab's ▶ starts the chip without an error, one at a time, and the keyboard of the voices lab plays it
  const PLAY = `[...document.querySelectorAll('.lab .play:not(#modes-play), .recipe button.play')]`
  const sounding = () =>
    js(
      `import('/manual-doc/audio.js').then((a) => [...a.LABS].filter(([, l]) => a.isSounding(l)).map(([id]) => id))`,
    )
  const plays = await js(`${PLAY}.length`)
  const started = []
  for (let i = 0; i < plays; i++) {
    await js(`${PLAY}[${i}].click()`)
    await sleep(200)
    started.push(...(await sounding()))
  }
  // the tutorial scrolls smoothly: jump there first, or the pointer lands where the key used to be
  await js(
    `document.querySelector('#mode-kbd [data-n="60"]').scrollIntoView({ block: 'center', behavior: 'instant' })`,
  )
  await click(`document.querySelector('#mode-kbd [data-n="60"]')`)
  await until('the voices lab sounding', async () =>
    (await sounding()).includes('modeslab') ? true : null,
  )
  assert.deepEqual(
    [...new Set(started)].sort(),
    [
      ...(await js(
        `import('/manual-doc/audio.js').then((a) => [...a.LABS.keys()])`,
      )),
    ]
      .filter((id) => id !== 'modeslab')
      .sort(),
    'each ▶ starts its own lab',
  )
  await sleep(300)
  assert.deepEqual(
    consoleErrors,
    [],
    `console errors in the tutorial: ${consoleErrors.join(' | ')}`,
  )
  const range = levels.map(([, l]) => l)
  ok(
    `tutorial: ${levels.length} lab states at ${Math.min(...range).toFixed(1)}..${Math.max(...range).toFixed(1)} LUFS through the worklet, TL 127 at ${silent === -Infinity ? 'digital silence' : silent.toFixed(1)}, ${plays} ▶ and the voices keyboard start clean, engine and wasm precached, worklet = editor render within ${heardVsEditor.toFixed(3)} dB`,
  )
}

// MIDI flash: survives a tab switch as one stream, records what it sent; a firmware that won't load blocks it
{
  await open(null)
  await cdp('Page.addScriptToEvaluateOnNewDocument', {
    source: `(() => {
      window.__sent = []
      const out = { id: 'out1', name: 'Fake Interface', state: 'connected', connection: 'open', type: 'output', send(d) { window.__sent.push(Array.from(d)) }, open: async () => out, close: async () => out, addEventListener() {}, removeEventListener() {} }
      const ma = { inputs: new Map(), outputs: new Map([['out1', out]]), sysexEnabled: true, onstatechange: null, addEventListener() {}, removeEventListener() {} }
      navigator.requestMIDIAccess = async () => ma
      const f = window.fetch
      window.fetch = (u, ...r) => localStorage.getItem('__t404') && String(u).endsWith('.hex') ? Promise.resolve(new Response('', { status: 404 })) : f(u, ...r)
    })()`,
  })
  const setSel = (sel, v) =>
    selectOption(js, `document.querySelector(${JSON.stringify(sel)})`, v, sel)
  const button = (txt) =>
    `[...document.querySelectorAll('button')].find((b) => b.textContent.trim() === ${JSON.stringify(txt)})`
  const status = () =>
    js(`document.querySelector('.flasher.firmware .status')?.textContent ?? ''`)
  const tab = (name) =>
    js(
      `[...document.querySelectorAll('.app-header a[data-view]')].find((a) => a.textContent.trim() === ${JSON.stringify(name)}).click()`,
    )
  await cdp('Page.navigate', { url: `${ORIGIN}/system` })
  await until('the MIDI output', () =>
    js(
      `[...document.querySelectorAll('.system-midi select option')].some((o) => o.value === 'out1') || null`,
    ),
  )
  await unfold()
  await setSel('.system-midi select', 'out1')
  await setSel('select[aria-label="Bank position 1"]', 'sys_slap_bass')
  // unknown module: the default stable asks first only if a newer-layout beta is offered beside it
  await ackIfAsked('midi')
  await until('Flash enabled', () =>
    js(`${button(flashLabel('midi'))}?.disabled === false || null`),
  )
  await js(`${button(flashLabel('midi'))}.click()`)
  await until('the send step', () =>
    js(`!!${button('Yes, send the firmware')} || null`),
  )
  await js(`${button('Yes, send the firmware')}.click()`)
  await until(
    'the flash running',
    async () => /Flashing over MIDI/.test(await status()) || null,
  )
  await setSel('select[aria-label="Bank position 1"]', 'sys_harp')
  await tab('Editor')
  const before = await js('window.__sent.length')
  await until(
    'the flash sending on the Editor tab',
    async () => (await js('window.__sent.length')) > before || null,
  )
  await tab('System')
  assert.match(
    await status(),
    /Flashing over MIDI/,
    'back on System the flash is still shown',
  )
  assert.equal(
    await js(`${button(flashLabel('midi'))}?.disabled`),
    true,
    'no second flash while one runs',
  )
  await until(
    'the flash done',
    async () => /sent over MIDI|✕/.test(await status()) || null,
    60000,
  )
  assert.match(await status(), /sent over MIDI/)
  // one ENTER, then pages 1..N and COMMIT, each once and in order
  const kinds = await js(
    `(() => { const un = (b) => { const o = []; for (let i = 0; i < b.length; ) { const m = b[i]; const n = Math.min(7, b.length - i - 1); for (let j = 0; j < n; j++) o.push(b[i + 1 + j] | ((m >> (6 - j)) & 1 ? 0x80 : 0)); i += 1 + n } return o }; return window.__sent.filter((s) => s[0] === 0xf0).map((s) => { const p = un(s.slice(2, -1)); return p.length === 3 ? -1 : p[3] }) })()`,
  )
  assert.equal(kinds.filter((k) => k === -1).length, 1, 'one bootloader entry')
  const pages = kinds.filter((k) => k !== -1)
  assert.ok(
    pages.every((p, i) => i === 0 || p === pages[i - 1] + 1),
    `pages strictly in order: ${pages.slice(0, 12)}…`,
  )
  await js(`${button('Yes')}.click()`)
  await until('the module record', () =>
    js(`localStorage.getItem('cv2612.onModule')`),
  )
  const rec = JSON.parse(await js(`localStorage.getItem('cv2612.onModule')`))
  assert.equal(
    rec.bank[0].name,
    'Slap Bass',
    'the record names what was sent, not a mid-flash edit',
  )

  await js(`localStorage.setItem('__t404', '1'); window.__sent = []`)
  await cdp('Page.navigate', { url: `${ORIGIN}/system` })
  await until('the MIDI output', () =>
    js(
      `[...document.querySelectorAll('.system-midi select option')].some((o) => o.value === 'out1') || null`,
    ),
  )
  await unfold()
  await setSel('.system-midi select', 'out1')
  await until('the load failure shown', () =>
    js(
      `[...document.querySelectorAll('.flasher.firmware .info')].some((e) => /can't be loaded/.test(e.textContent)) || null`,
    ),
  )
  assert.equal(
    await js(`${button(flashLabel('midi'))}.disabled`),
    true,
    'Flash disabled when the image cannot load',
  )
  assert.equal(
    await js('window.__sent.length'),
    0,
    'nothing sent to the module',
  )
  await js(`localStorage.removeItem('__t404')`)
  ok(
    'MIDI flash: runs on across a tab switch as one ordered stream, records the bank it sent; an image that will not load disables Flash and sends nothing',
  )
}

// Flash firmware: an image on an older EEPROM layout than the module's asks first, and sends nothing until ticked
{
  const all = parseCatalog(
    JSON.parse(
      readFileSync(
        new URL('../public/firmware/manifest.json', import.meta.url),
        'utf8',
      ),
    ),
  ).firmwares
  const top = Math.max(...all.map((f) => f.eepromMagic))
  const newer = all.find((f) => f.eepromMagic === top)
  const older = all.find((f) => f.eepromMagic < top)
  assert.ok(newer && older, 'the catalog spans two EEPROM layouts')
  const select = `document.querySelector('.flasher.firmware select')`
  const warning = `document.querySelector('[data-ui="flash-downgrade"]')`
  const flashBtn = `[...document.querySelectorAll('button')].find((b) => b.textContent.trim() === ${JSON.stringify(flashLabel('midi'))})`
  const pick = async (id) => {
    await js(
      `(() => { const s = ${select}; Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, 'value').set.call(s, ${JSON.stringify(id)}); s.dispatchEvent(new Event('change', { bubbles: true })) })()`,
    )
    await until(`${id} picked`, () =>
      js(`${select}.value === ${JSON.stringify(id)} || null`),
    )
    await js('new Promise(requestAnimationFrame)')
  }
  // what the MIDI route promises about memory: the LED note and the route card
  const keepClaims = () =>
    js(
      `[document.querySelector('[data-ui="flash-led-note"]').textContent, document.querySelectorAll('[data-ui="flash-path"] label.path')[0].querySelector('.info').textContent].filter((t) => /Keeps/.test(t)).length`,
    )
  const warnText = () =>
    js(`${warning}?.querySelector('.warn').textContent ?? null`)
  const openAdmin = async (record) => {
    // a hash-only change keeps the document: the reload below is the real load
    await cdp('Page.navigate', { url: `${ORIGIN}/system#admin` })
    await until('the System page', () =>
      js(`!!document.querySelector('details.flasher') || null`),
    )
    await js(
      `(() => { localStorage.clear(); ${record ? `localStorage.setItem(${JSON.stringify(STORAGE_KEY.onModule)}, ${JSON.stringify(JSON.stringify(record))})` : ''} })()`,
    )
    await reloaded(
      () => cdp('Page.reload'),
      'the MIDI output after reload',
      `[...document.querySelectorAll('.system-midi select option')].some((o) => o.value === 'out1')`,
    )
    await unfold()
    await js(
      `(() => { const s = document.querySelector('.system-midi select'); Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, 'value').set.call(s, 'out1'); s.dispatchEvent(new Event('change', { bubbles: true })) })()`,
    )
    await until('the release select', () =>
      js(`(${select}?.options.length ?? 0) > 1 || null`),
    )
  }

  // the module was last flashed from here with the newest layout
  const record = {
    v: 1,
    at: new Date().toISOString(),
    firmware: newer.label,
    route: 'midi',
    bank: null,
  }
  await openAdmin(record)
  await pick(newer.id)
  assert.equal(await warnText(), null, `${newer.label} over itself: no warning`)
  await pick(older.id)
  const text = await warnText()
  assert.match(
    text ?? '',
    new RegExp(
      `^The module was last flashed from this browser with ${newer.label.replace(/[()]/g, '\\$&')}, a newer memory layout than this firmware's: its patches, settings and bindings go back to factory\\. Calibration is kept\\.$`,
    ),
  )
  await until('Flash held back', () => js(`${flashBtn}.disabled || null`))
  assert.equal(
    await keepClaims(),
    0,
    'with the warning shown, nothing on the MIDI route says it keeps the patches',
  )
  assert.match(
    await js(`${flashBtn}.nextElementSibling?.textContent ?? ''`),
    /accept the reset to factory/,
  )
  await js(`window.__sent = []; ${flashBtn}.click()`)
  await drainWire(js, 'window.__sent.length', {
    what: 'Flash unticked',
    sends: false,
    quietMs: 800,
  })
  assert.equal(
    await js(`!!document.querySelector('.flasher.firmware .status')`),
    false,
    'no flash started',
  )
  assert.equal(await js('window.__sent.length'), 0, 'nothing sent unticked')
  if (process.env.DOWNGRADE_SHOT) {
    const r = await js(
      `(() => { const e = document.querySelector('details.firmware'); e.scrollIntoView({ block: 'start' }); const t = e.getBoundingClientRect(); return { x: t.x + scrollX, y: t.y + scrollY, width: t.width, height: Math.min(t.height, 1600) } })()`,
    )
    const png = await cdp('Page.captureScreenshot', {
      format: 'png',
      clip: { ...r, scale: 1 },
      captureBeyondViewport: true,
    })
    writeFileSync(process.env.DOWNGRADE_SHOT, Buffer.from(png.data, 'base64'))
  }
  await js(`${warning}.querySelector('input[type=checkbox]').click()`)
  await until('Flash enabled once ticked', () =>
    js(`${flashBtn}.disabled === false || null`),
  )
  await js(`${flashBtn}.click()`)
  await until('the entry SysEx', () =>
    js(`window.__sent.some((m) => m[0] === 0xf0) || null`),
  )
  await until('the blue-LED step', () =>
    js(
      `[...document.querySelectorAll('button')].some((b) => b.textContent.trim() === 'Yes, send the firmware') || null`,
    ),
  )
  await pick(newer.id)
  assert.equal(await warnText(), null, 'the newest layout: no warning')
  assert.equal(
    await keepClaims(),
    2,
    'no warning: the LED note and the route card say the patches are kept',
  )
  await pick(older.id)
  assert.equal(
    await js(`${warning}.querySelector('input').checked`),
    true,
    'the tick holds for the image it was given to',
  )

  // ICSP with "Reset patches and settings to factory" chosen: already explicit
  await openAdmin(record)
  await js(
    `document.querySelectorAll('[data-ui="flash-path"] label.path')[1].click()`,
  )
  await until('the ICSP path', () =>
    js(`!!document.querySelector('[data-ui="flash-eeprom"]') || null`),
  )
  await pick(older.id)
  assert.ok(await warnText(), 'ICSP, Keep everything: the warning shows')
  await js(
    `[...document.querySelectorAll('[data-ui="flash-eeprom"] label.choice')].find((l) => /Reset patches/.test(l.textContent)).querySelector('input').click()`,
  )
  await until(
    'no warning with the reset chosen',
    async () => (await warnText()) === null || null,
  )

  // a .hex from disk says nothing of its layout: it asks like a release that resets, on every flash step
  const UNSAID =
    "This .hex does not say which memory layout its firmware uses: unless it is the module's, its patches, settings and bindings go back to factory. Calibration is kept."
  const loadHex = async (entry, name) => {
    const path = join(work, name)
    writeFileSync(
      path,
      readFileSync(
        new URL(`../public/firmware/${entry.file}`, import.meta.url),
      ),
    )
    const { root } = await cdp('DOM.getDocument')
    const { nodeId } = await cdp('DOM.querySelector', {
      nodeId: root.nodeId,
      selector: '.flasher.firmware label.file input[type=file]',
    })
    assert.ok(nodeId, 'the Load .hex… input')
    await cdp('DOM.setFileInputFiles', { nodeId, files: [path] })
    await until(`${name} as the firmware`, () =>
      js(
        `${select}.selectedOptions[0]?.textContent === ${JSON.stringify(name)} || null`,
      ),
    )
    await js('new Promise(requestAnimationFrame)')
  }
  const sysex = () => js(`window.__sent.filter((m) => m[0] === 0xf0).length`)
  const sendBtn = `[...document.querySelectorAll('button')].find((b) => b.textContent.trim() === 'Yes, send the firmware')`
  const flashStatus = () =>
    js(`document.querySelector('.flasher.firmware .status')?.textContent ?? ''`)
  await openAdmin(record)
  await pick(newer.id)
  assert.equal(await warnText(), null, 'the release itself: no warning')
  // the module runs the newest layout, the file is a build on another one
  await loadHex(older, 'other layout.hex')
  assert.equal(await warnText(), UNSAID, 'a .hex on another layout warns')
  await until('Flash held back for the file', () =>
    js(`${flashBtn}.disabled || null`),
  )
  assert.equal(await keepClaims(), 0, 'nothing says the patches are kept')
  await js(`window.__sent = []; ${flashBtn}.click()`)
  await drainWire(js, 'window.__sent.length', {
    what: 'Flash unticked with the file',
    sends: false,
    quietMs: 800,
  })
  assert.equal(await flashStatus(), '', 'no flash started with the file')
  assert.equal(await js('window.__sent.length'), 0, 'nothing sent unticked')
  await js(`${warning}.querySelector('input[type=checkbox]').click()`)
  await until('Flash enabled once the file is accepted', () =>
    js(`${flashBtn}.disabled === false || null`),
  )
  // another file under the same name is another image: the tick does not carry over
  await loadHex(newer, 'other layout.hex')
  assert.equal(
    await warnText(),
    UNSAID,
    'a .hex warns even when it is byte for byte a release on the module layout',
  )
  await until('the tick dropped with the new file', () =>
    js(`${flashBtn}.disabled || null`),
  )

  // a release enters the bootloader unasked; a .hex loaded before the send step still has to be accepted
  await openAdmin(record)
  await pick(newer.id)
  await js(`window.__sent = []; ${flashBtn}.click()`)
  await until('the send step', () => js(`!!${sendBtn} || null`))
  assert.equal(await sysex(), 1, 'the entry message only')
  await loadHex(older, 'late pick.hex')
  assert.equal(await warnText(), UNSAID)
  await js(`${sendBtn}.click()`)
  await until(
    'the send refused',
    async () => /✕ tick the box above/.test(await flashStatus()) || null,
  )
  await drainWire(js, 'window.__sent.length', {
    what: 'the refused send',
    sends: false,
  })
  assert.equal(await sysex(), 1, 'no firmware page sent past the unticked box')
  assert.ok(await js(`!!${sendBtn}`), 'the send step stays, to retry')
  await js(`${warning}.querySelector('input[type=checkbox]').click()`)
  await js('new Promise(requestAnimationFrame)')
  await js(`${sendBtn}.click()`)
  await until(
    'pages sent once accepted',
    async () => (await sysex()) > 1 || null,
  )

  // nothing known about the module: warn below the newest layout only
  await openAdmin(null)
  await pick(older.id)
  const first = all
    .filter((f) => f.eepromMagic === top)
    .sort((a, b) => versionKey(a.version) - versionKey(b.version))[0]
  assert.equal(
    await warnText(),
    `If the module runs ${first.version} or later, its patches, settings and bindings go back to factory with this firmware. Calibration is kept.`,
  )
  assert.equal(await js(`${flashBtn}.disabled`), true)
  await pick(newer.id)
  assert.equal(await warnText(), null)
  assert.equal(await js(`${flashBtn}.disabled`), false)
  // public page: the newest stable is the default; with a newer-layout beta offered beside it, it warns too
  await reloaded(
    () => cdp('Page.navigate', { url: `${ORIGIN}/system` }),
    'the public System page',
    `!!document.querySelector('details.flasher')`,
  )
  await unfold()
  await until('the release select', () =>
    js(`(${select}?.options.length ?? 0) > 0 || null`),
  )
  await js('new Promise(requestAnimationFrame)')
  const shown = publicFirmwares(all.filter((f) => f.autoEnter))
  const shownTop = Math.max(...shown.map((f) => f.eepromMagic))
  const shownFirst = shown
    .filter((f) => f.eepromMagic === shownTop)
    .sort((a, b) => versionKey(a.version) - versionKey(b.version))[0]
  assert.equal(
    await warnText(),
    shown[0].eepromMagic < shownTop
      ? `If the module runs ${shownFirst.version} or later, its patches, settings and bindings go back to factory with this firmware. Calibration is kept.`
      : null,
    'public, unknown module: judged against the two offered',
  )
  // offline: one online visit must be enough to flash any public firmware with no network
  const offered = ['manifest.json', ...shown.map((f) => f.file)]
  await until('the service worker has precached what the flasher offers', () =>
    js(`(async () => {
      if (!navigator.serviceWorker.controller) return null
      const urls = (await Promise.all((await caches.keys()).map(async (n) => (await (await caches.open(n)).keys()).map((r) => new URL(r.url).pathname)))).flat()
      return ${JSON.stringify(offered)}.every((f) => urls.includes('/firmware/' + f)) || null
    })()`),
  )
  await cdp('Network.enable')
  await cdp('Network.emulateNetworkConditions', {
    offline: true,
    latency: 0,
    downloadThroughput: -1,
    uploadThroughput: -1,
  })
  const offline =
    await js(`Promise.all(${JSON.stringify([...offered, '__not-precached.hex'])}.map(async (f) => {
    try { const r = await fetch('/firmware/' + f, { cache: 'no-store' }); return [f, r.status, (await r.text()).length] }
    catch (e) { return [f, 'network error', 0] }
  }))`)
  await cdp('Network.emulateNetworkConditions', {
    offline: false,
    latency: 0,
    downloadThroughput: -1,
    uploadThroughput: -1,
  })
  assert.deepEqual(
    offline.at(-1),
    ['__not-precached.hex', 'network error', 0],
    'offline emulation must cut the network (a file the worker does not hold fails), or the check below proves nothing',
  )
  for (const [f, status, size] of offline.slice(0, -1))
    assert.ok(
      status === 200 && size > 0,
      `offline, the flasher gets ${f}: ${status}, ${size} bytes: it must come from the precache`,
    )
  await js('localStorage.clear()')
  ok(
    `reset warning: ${older.label} over a module last flashed with ${newer.label} warns and sends nothing until ticked, then enters the bootloader; a loaded .hex warns whatever it holds, at the Flash button and at the send step; ICSP with Reset chosen does not ask; unknown module warns below ${first.version}'s layout on #admin, and on the public page against the stable and beta it offers; offline, the catalog and both offered images come from the precache`,
  )
}

// a link card adds its instrument; 🔗 links a saved library entry, whatever its name length
{
  await open(null)
  const lib = FACTORY_SOUNDS
  const { name: _n, ...harp } = { ...lib[5], fb: (lib[5].fb + 3) % 8 }
  const library = () =>
    js(`JSON.parse(localStorage.getItem(${SK.lastState})).library`)
  await cdp('Page.navigate', {
    url: instrumentLinkUrl(`${ORIGIN}/`, 'Linked Harp', harp),
  })
  await until('the shared card', () =>
    js(`!!document.querySelector('.card-actions .primary') || null`),
  )
  await click(`document.querySelector('.card-actions .primary')`)
  await until(
    'the instrument in the library',
    async () =>
      Object.values(await library()).some((e) => e.name === 'Linked Harp') ||
      null,
  )
  assert.equal(
    Object.values(await library()).filter((e) => e.name === 'Linked Harp')
      .length,
    1,
    'one entry added',
  )

  const long = `Long ${'x'.repeat(70)}`
  await js(
    `(() => { const s = JSON.parse(localStorage.getItem(${SK.lastState})); const e = Object.values(s.library).find((e) => e.name === 'Linked Harp'); e.name = ${JSON.stringify(long)}; e.instrument.origin = e.id; localStorage.setItem(${SK.lastState}, JSON.stringify(s)) })()`,
  )
  await reloaded(
    () => cdp('Page.reload'),
    'the editor after reload',
    `!!document.querySelector('button[title="${TITLE.browse}"]')`,
  )
  if (!(await js(`!!document.querySelector('#browser')`)))
    await click(`document.querySelector('button[title="${TITLE.browse}"]')`)
  // a save from before the name rule loads the name cut to it, and links it under that name
  const cut = long.slice(0, NAME_MAX)
  const row = `[...document.querySelectorAll('.instruments-list nav')].find((n) => n.querySelector('a').textContent === ${JSON.stringify(cut)})`
  await until('the saved entry listed under its cut name', () =>
    js(`!!${row} || null`),
  )
  await pointAtRow(row)
  await click(
    `${row}.querySelector('button[title="${TITLE.shareLibraryEntry}"]')`,
  )
  const text = await until('the link notice', () =>
    js(
      `[...document.querySelectorAll('.say-notice')].map((e) => e.textContent).join(' ') || null`,
    ),
  )
  assert.match(
    text,
    /Link copied|Copy this link/,
    `🔗 on a saved, long-named entry makes a link: ${text}`,
  )
  ok(
    'a shared link card adds its instrument; 🔗 links a saved entry with a long name',
  )
}

// 🔗 on the Library rows: the edited sound's links the last clicked cell, unsaved edits included;
// the open patch's, opened in a fresh page, adds the patch equal to its source, renamed on a clash
{
  await open(null)
  const stubClipboard = () =>
    js(
      `window.__copied = []; Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { writeText: async (t) => { window.__copied.push(t) } } })`,
    )
  await stubClipboard()
  const saved = () => js(`JSON.parse(localStorage.getItem(${SK.lastState}))`)
  const copied = (n) =>
    until(`link ${n} copied`, () =>
      js(`window.__copied.length >= ${n} ? window.__copied[${n - 1}] : null`),
    )
  const gridCell = (sid, cid) =>
    `document.querySelectorAll('.instruments-matrix tbody tr')[${sid}].querySelectorAll('td.cell')[${cid}]`
  await js(`window.prompt = () => 'Shared Song'`)
  await currentAction(PATCH_LIB, 'rename')
  await click(gridCell(1, 2))
  await js(
    `(() => { const r = document.querySelectorAll('.channel .operator')[3].querySelectorAll('input[type=range]')[2]; Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(r, '55'); r.dispatchEvent(new Event('input', { bubbles: true })) })()`,
  )
  await until(
    'B3 edited',
    async () =>
      (await js(`${gridCell(1, 2)}.textContent`)).endsWith('(*)') || null,
  )
  await click(gridCell(0, 0))
  await click(gridCell(1, 2), 2)
  assert.equal(
    await js(`document.querySelector('nav.section-bar .cell-ref').textContent`),
    '2 cells',
  )
  await currentAction(INST_LIB, 'share link')
  const cellLink = await copied(1)
  const state1 = await until('the edit saved', async () => {
    const s = await saved()
    const p = s?.patches[s.pid]
    return p?.name === 'Shared Song' &&
      p.scenes[1].channels[2].operators[3].tl === 55
      ? s
      : null
  })
  const { origin, ...b3 } = state1.patches[state1.pid].scenes[1].channels[2]
  assert.deepEqual(
    instrumentLinkFromUrl(cellLink),
    { name: state1.library[origin].name, instrument: b3 },
    'the cell 🔗 links B3, the last clicked cell, with its unsaved edit, named after its instrument',
  )
  assert.notEqual(
    state1.patches[state1.pid].scenes[0].channels[0].operators[3].tl,
    55,
    'fixture: A1, the first selected, differs from B3',
  )

  await currentAction(PATCH_LIB, 'share link')
  const patchLink = await copied(2)
  assert.match(
    await js(`document.querySelector('.say-notice')?.textContent ?? ''`),
    /Link copied: patch /,
  )
  const source = state1.patches[state1.pid]
  const bySound = (p) => ({ routing: p.routing, scenes: p.scenes })

  // a fresh page: empty storage, the link opens the card, Add makes the patch
  await js(`localStorage.clear()`)
  const addFromLink = async () => {
    await cdp('Page.navigate', { url: patchLink })
    await until('the patch card', () =>
      js(
        `!!document.querySelector('.patch-card .card-actions .primary') || null`,
      ),
    )
    const label = await js(
      `document.querySelector('.patch-card .card-actions .primary').textContent`,
    )
    assert.match(label, /^Add patch .+ with its \d+ instruments?$/)
    assert.equal(
      await js(`location.search`),
      '',
      'the link leaves the address bar at once',
    )
    const before = await js(
      `document.querySelector('section.patch nav.section-bar > select').options.length`,
    )
    await click(`document.querySelector('.patch-card .card-actions .primary')`)
    await until('the card closed', () =>
      js(`!document.querySelector('.patch-card') || null`),
    )
    return until('the patch saved', async () => {
      const s = await saved()
      return Object.keys(s?.patches ?? {}).length === before + 1 ? s : null
    })
  }
  const fresh = await addFromLink()
  const added = fresh.patches[fresh.pid]
  assert.equal(added.name, source.name, 'no clash: the name is kept')
  assert.deepEqual(
    bySound(added),
    bySound(source),
    'the added patch equals its source',
  )
  const count = Object.keys(fresh.patches).length

  // the same link again: a new patch beside the first, never over it
  const again = await addFromLink()
  assert.equal(Object.keys(again.patches).length, count + 1, 'a new patch')
  assert.equal(
    again.patches[again.pid].name,
    `${source.name} (2)`,
    'a clash is renamed as a copy',
  )
  assert.deepEqual(
    again.patches[fresh.pid],
    added,
    'the first copy is untouched',
  )
  assert.equal(
    Object.keys(again.library).length,
    Object.keys(fresh.library).length,
    'identical instruments are reused, not added twice',
  )
  ok(
    'Instrument 🔗 links the last clicked cell with its unsaved edits; Patch 🔗 opens in a fresh page as a card that adds an equal patch, a clash renamed, nothing overwritten',
  )
}

// Patch 🔗 with one whole scene selected copies that scene; opened in a fresh page, its card pastes
// it over a scene of the open patch, and Undo / Ctrl+Z bring that scene back, in edit order
{
  await open(null)
  await js(
    `window.__copied = []; Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { writeText: async (t) => { window.__copied.push(t) } } })`,
  )
  const saved = () => js(`JSON.parse(localStorage.getItem(${SK.lastState}))`)
  const copied = (n) =>
    until(`link ${n} copied`, () =>
      js(`window.__copied.length >= ${n} ? window.__copied[${n - 1}] : null`),
    )
  const noticeText = () =>
    js(`document.querySelector('.say-notice')?.textContent ?? ''`)
  const gridCell = (sid, cid) =>
    `document.querySelectorAll('.instruments-matrix tbody tr')[${sid}].querySelectorAll('td.cell')[${cid}]`
  const letter = (sid) =>
    `document.querySelectorAll('.instruments-matrix td.scene')[${sid}].querySelector('button')`
  const shareTitle = async () => {
    await openLibrary(PATCH_LIB)
    const t = await js(
      `${rowButton(currentRow(PATCH_LIB), 'share link')}.title`,
    )
    await closeLibrary(PATCH_LIB)
    return t
  }
  const share = () => currentAction(PATCH_LIB, 'share link')
  const setTl = (v) =>
    js(
      `(() => { const r = document.querySelectorAll('.channel .operator')[3].querySelectorAll('input[type=range]')[2]; Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(r, '${v}'); r.dispatchEvent(new Event('input', { bubbles: true })) })()`,
    )
  const sound = ({ origin: _o, ...inst }) => inst
  // a scene by what it plays: LFO, and each voice as [instrument name, exact sound]
  const sceneOf = (s, sid) => ({
    lfo: s.patches[s.pid].scenes[sid].lfo,
    voices: s.patches[s.pid].scenes[sid].channels.map((c) => [
      s.library[c.origin].name,
      sound(c),
    ]),
  })
  const scenesOf = (s) => [0, 1, 2, 3].map((sid) => sceneOf(s, sid))

  // an unsaved edit on B2, and B's LFO away from the others
  await click(gridCell(1, 1))
  await setTl(57)
  const edited = await until('B2 edited and saved', async () => {
    const s = await saved()
    return s?.patches[s.pid].scenes[1].channels[1].operators[3].tl === 57
      ? s
      : null
  })
  assert.ok(
    (await js(`${gridCell(1, 1)}.textContent`)).endsWith('(*)'),
    'fixture: B2 carries an unsaved edit',
  )

  assert.equal(await shareTitle(), TITLE.sharePatch, 'one cell: the patch')
  await share()
  const one = await copied(1)
  assert.ok(patchLinkFromUrl(one), 'one cell selected copies a patch link')
  assert.equal(sceneLinkFromUrl(one), null)

  await doubleClick(letter(1))
  await until('scene B selected', async () =>
    (await saved()).selection.length === 6 ? true : null,
  )
  assert.equal(
    await shareTitle(),
    TITLE.shareScene('B'),
    'scene B selected: the title says scene B',
  )
  await share()
  const sceneLink = await copied(2)
  assert.match(await noticeText(), /Link copied: scene B of /)
  const shared = sceneLinkFromUrl(sceneLink)
  assert.ok(shared, 'scene B selected copies a scene link')
  assert.equal(patchLinkFromUrl(sceneLink), null)
  const sourceB = sceneOf(edited, 1)
  assert.deepEqual(
    {
      lfo: shared.scene.lfo,
      voices: shared.scene.channels.map((c) => [
        shared.sources[c.origin].name,
        sound(c),
      ]),
    },
    sourceB,
    'the scene link is scene B, the unsaved edit on B2 included',
  )

  await doubleClick(letter(2), 2)
  await until('scenes B and C selected', async () =>
    (await saved()).selection.length === 12 ? true : null,
  )
  assert.equal(await shareTitle(), TITLE.sharePatch, 'two scenes: the patch')
  await share()
  assert.ok(
    patchLinkFromUrl(await copied(3)),
    'a two-scene selection copies a patch link',
  )

  // a fresh profile: the default patch, one click to have it saved
  await open(null)
  await click(gridCell(3, 5))
  const base = await until('the fresh state saved', saved)
  assert.notDeepEqual(
    sceneOf(base, 2),
    sourceB,
    'fixture: the fresh scene C differs from the shared B',
  )
  const openCard = async () => {
    await cdp('Page.navigate', { url: sceneLink })
    await until('the scene card', () =>
      js(`!!document.querySelector('.scene-card') || null`),
    )
    assert.equal(await js(`location.search`), '', 'the link leaves at once')
  }
  const pasteInto = async (sid) => {
    const before = JSON.stringify(await saved())
    await click(
      `document.querySelector('.scene-card button[aria-label="Paste into scene ${'ABCD'[sid]}"]')`,
    )
    await until('the card closed', () =>
      js(`!document.querySelector('.scene-card') || null`),
    )
    return until('the paste saved', async () => {
      const s = await saved()
      return JSON.stringify(s) !== before ? s : null
    })
  }
  await openCard()
  assert.deepEqual(
    await js(
      `[...document.querySelectorAll('.scene-card tbody td')].map((td) => td.textContent)`,
    ),
    sourceB.voices.map(([name], cid) => (cid === 1 ? `${name} (*)` : name)),
    'the card lists the six voices, the edited one marked',
  )
  assert.deepEqual(
    await js(
      `[...document.querySelectorAll('.scene-card .card-actions button')].map((b) => b.textContent)`,
    ),
    ['A', 'B', 'C', 'D', 'Not now'],
  )
  const pasted = await pasteInto(2)
  const scenes = scenesOf(pasted)
  assert.deepEqual(scenes[2], sourceB, 'scene C is now the shared scene B')
  assert.deepEqual(
    [scenes[0], scenes[1], scenes[3]],
    [0, 1, 3].map((sid) => sceneOf(base, sid)),
    'A, B and D are untouched',
  )
  assert.deepEqual(
    pasted.patches[pasted.pid].routing,
    base.patches[base.pid].routing,
    'the routing is untouched',
  )
  assert.equal(
    Object.keys(pasted.library).length,
    Object.keys(base.library).length,
    'factory instruments are reused, none added',
  )
  assert.match(await noticeText(), /^Pasted into scene C of /)
  assert.ok(
    await js(`!!document.querySelector('.say-notice .card-action')`),
    'the notice offers Undo',
  )

  // Ctrl+Z puts C back; a second one has nothing to undo
  const backToBase = (what) =>
    until(what, async () => {
      const s = await saved()
      return JSON.stringify(scenesOf(s)) === JSON.stringify(scenesOf(base))
        ? s
        : null
    })
  await ctrl('z')
  await backToBase('Ctrl+Z restores scene C')
  assert.match(await noticeText(), /^Undid: paste into scene C/)
  await ctrl('z')
  await sleep(200)
  assert.deepEqual(
    scenesOf(await saved()),
    scenesOf(base),
    'nothing more to undo',
  )

  // the notice's Undo button does the same
  await openCard()
  await pasteInto(2)
  await click(`document.querySelector('.say-notice .card-action')`)
  await backToBase('Undo restores scene C')
  assert.equal(
    await js(`!!document.querySelector('.say-notice .card-action')`),
    false,
    'Undo is gone once used',
  )

  // an edit after the paste is undone first, then the paste; Ctrl+Z in a text field stays the field's
  await openCard()
  const pastedD = await pasteInto(3)
  await click(gridCell(0, 2))
  await setTl(11)
  const otherEdit = await until('A3 edited', async () => {
    const s = await saved()
    return s.patches[s.pid].scenes[0].channels[2].operators[3].tl === 11
      ? s
      : null
  })
  await js(
    `(() => { const i = document.createElement('input'); i.id = 'scratch-text'; document.body.append(i); i.focus() })()`,
  )
  await ctrl('z')
  await sleep(200)
  assert.deepEqual(
    scenesOf(await saved()),
    scenesOf(otherEdit),
    'Ctrl+Z inside a text field undoes nothing in the patch',
  )
  await js(`document.getElementById('scratch-text').remove()`)
  await ctrl('z')
  await until('A3 back before D', async () =>
    JSON.stringify(scenesOf(await saved())) ===
    JSON.stringify(scenesOf(pastedD))
      ? true
      : null,
  )
  await ctrl('z')
  const undone = await until('D restored', async () => {
    const s = await saved()
    return JSON.stringify(sceneOf(s, 3)) === JSON.stringify(sceneOf(base, 3))
      ? s
      : null
  })
  assert.deepEqual(
    scenesOf(undone),
    scenesOf(base),
    'two Ctrl+Z: the A3 edit, then the paste',
  )
  await ctrlShift('z')
  await until('Ctrl+Shift+Z pastes D again', async () =>
    JSON.stringify(scenesOf(await saved())) ===
    JSON.stringify(scenesOf(pastedD))
      ? true
      : null,
  )
  assert.match(await noticeText(), /^Redid: paste into scene D/)

  // a paste over unsaved edits asks nothing; Ctrl+Z brings the edits back
  await click(gridCell(1, 0))
  await click(gridCell(2, 4))
  await setTl(33)
  const editedC = await until('C5 edited', async () => {
    const s = await saved()
    return s.patches[s.pid].scenes[2].channels[4].operators[3].tl === 33
      ? s
      : null
  })
  await openCard()
  await js(
    `window.__asked = []; window.confirm = (m) => { window.__asked.push(m); return false }`,
  )
  const overEdit = await pasteInto(2)
  assert.deepEqual(await js(`window.__asked`), [], 'no dialog')
  assert.deepEqual(sceneOf(overEdit, 2), sourceB, 'the paste lands over C5')
  await ctrl('z')
  await until('the C5 edit back', async () =>
    JSON.stringify(scenesOf(await saved())) ===
    JSON.stringify(scenesOf(editedC))
      ? true
      : null,
  )
  ok(
    'Patch 🔗 copies scene B (unsaved edits included) when B alone is selected, else the patch; the scene card pastes it over C leaving A/B/D and routing alone, over unsaved edits without asking; Undo and Ctrl+Z restore C, a later edit first, Ctrl+Shift+Z redoes, not from a text field',
  )
}

// Patch Library: the bar keeps the picker, LIVE and «Library»; the popup creates, renames, switches
// and deletes (by name, moving to the neighbour first, never the last one), and stays open on a pick
{
  await open(null)
  const names = () =>
    js(
      `[...document.querySelector('nav.section-bar select').options].map((o) => o.text)`,
    )
  const current = () =>
    js(
      `(() => { const s = document.querySelector('nav.section-bar select'); return s.options[s.selectedIndex].text })()`,
    )
  const stored = async () =>
    Object.values(
      JSON.parse(await js(`localStorage.getItem(${SK.lastState})`)).patches,
    ).map((p) => p.name)
  const row = (name) =>
    `[...document.querySelectorAll('#patch-library nav.instrument-entry')].find((n) => n.querySelector('a').textContent === ${JSON.stringify(name)})`
  const DEL = (name) => rowButton(row(name), 'delete')
  const NEW = `document.querySelector('#patch-library > nav .toolbar button[aria-label="new"]')`
  assert.deepEqual(
    await js(
      `[...document.querySelectorAll('section.patch nav.section-bar button')].map((b) => b.getAttribute('aria-label'))`,
    ),
    ['live', 'patch library'],
    'the Patch bar keeps only the everyday actions',
  )
  await openLibrary(PATCH_LIB)
  assert.deepEqual(
    await js(
      `[...document.querySelectorAll('#patch-library .browser-tabs a')].map((a) => a.textContent)`,
    ),
    ['Patches', 'Kits'],
  )
  assert.deepEqual(
    await js(
      `[...document.querySelectorAll('#patch-library > nav .toolbar button')].map((b) => b.getAttribute('aria-label') ?? b.title)`,
    ),
    ['new', 'import'],
    'the header holds what acts on no row',
  )
  const only = (await names())[0]
  assert.equal((await names()).length, 1, 'a fresh editor has one patch')
  assert.deepEqual(
    await js(
      `[...${row(only)}.querySelectorAll('button')].map((b) => [b.getAttribute('aria-label'), b.disabled])`,
    ),
    [
      ['rename', false],
      ['duplicate', false],
      ['export', false],
      ['daw clip', false],
      ['share link', false],
      ['delete', true],
    ],
    'every patch action on its row; the last patch cannot be deleted',
  )
  await js(`window.prompt = () => 'Second'`)
  await click(NEW)
  await js(`window.prompt = () => 'Third'`)
  await click(NEW)
  assert.deepEqual(await names(), [only, 'Second', 'Third'])
  assert.equal(await current(), 'Third', 'a new patch is the one playing')
  assert.ok(await isOpen(PATCH_LIB), 'new leaves the Library open')
  assert.ok(
    !(await js(`${DEL('Third')}.disabled`)),
    'enabled with more than one patch',
  )
  // a row acts on its own patch, not on the one playing
  await js(`window.prompt = () => 'Second B'`)
  await clickRow(row('Second'), 'rename')
  assert.deepEqual(await names(), [only, 'Second B', 'Third'])
  assert.equal(
    await current(),
    'Third',
    'renaming another patch does not switch',
  )
  await js(
    `window.__asked = []; window.confirm = (m) => { window.__asked.push(m); return false }`,
  )
  await clickRow(row('Third'), 'delete')
  assert.deepEqual(await js('window.__asked'), ['Delete the patch "Third"?'])
  assert.deepEqual(
    await names(),
    [only, 'Second B', 'Third'],
    'cancel keeps it',
  )
  await js(`window.confirm = () => true`)
  await clickRow(row('Third'), 'delete')
  assert.deepEqual(await names(), [only, 'Second B'])
  assert.equal(await current(), 'Second B', 'moves to the previous patch')
  // a click on a row switches to it and closes the Library; row actions leave it open
  assert.ok(await isOpen(PATCH_LIB), 'row actions leave the Library open')
  await click(`${row(only)}.querySelector('a')`)
  await until('switched by a click', async () =>
    (await current()) === only ? true : null,
  )
  await until(
    'a pick closes the Library',
    async () => !(await isOpen(PATCH_LIB)) || null,
  )
  await openLibrary(PATCH_LIB)
  await clickRow(row(only), 'delete')
  assert.deepEqual(await names(), ['Second B'])
  assert.equal(await current(), 'Second B', 'the first one moves to the next')
  assert.deepEqual(
    await until('the saved state drops the patch', async () => {
      const s = await stored()
      return s.length === 1 ? s : null
    }),
    ['Second B'],
  )
  assert.ok(
    await js(`${DEL('Second B')}.disabled`),
    'disabled again at one patch',
  )
  // deleting a patch that is not playing keeps the one playing
  await js(`window.prompt = () => 'Fourth'`)
  await click(NEW)
  await clickRow(row('Second B'), 'delete')
  assert.deepEqual(await names(), ['Fourth'])
  assert.equal(await current(), 'Fourth')
  await click(
    `document.querySelector('#patch-library .browser-tabs a[data-tab="kits"]')`,
  )
  assert.deepEqual(
    await js(
      `[...document.querySelectorAll('#patch-library [data-ui="patch-kits"] nav a')].map((a) => a.textContent).sort()`,
    ),
    JSON.parse(
      readFileSync(
        new URL('../src/scenePresets.json', import.meta.url),
        'utf8',
      ),
    )
      .patches.map((p) => p.name)
      .sort(),
    'the patch kits are in the Patch Library',
  )
  for (const type of ['keyDown', 'keyUp'])
    await cdp('Input.dispatchKeyEvent', {
      type,
      key: 'Escape',
      code: 'Escape',
      windowsVirtualKeyCode: 27,
    })
  await until(
    'Escape closes it',
    async () => !(await isOpen(PATCH_LIB)) || null,
  )
  ok(
    'Patch Library: the bar keeps picker, LIVE and Library; new, rename, delete act on their row (confirm by name, cancel keeps it, neighbour, last one stays), a pick switches and closes it, row actions keep it open, patch kits there, Escape closes',
  )
}

// Instrument Library: a pick loads the sound and the popup stays open, to try one after another
// while something plays; ↑/↓ on the closed picker change the sound live; Escape closes
{
  await open(null)
  const cellName = () =>
    js(
      `document.querySelector('.instruments-matrix td.cell.active').textContent`,
    )
  const entry = (name) =>
    `document.querySelector('#browser .instrument-entry a[data-name=${JSON.stringify(name)}]')`
  const currentName = () =>
    js(`${currentRow(INST_LIB)}?.querySelector('a').textContent ?? null`)
  await openLibrary(INST_LIB)
  assert.deepEqual(
    await js(
      `[...document.querySelectorAll('#browser > nav .toolbar button')].map((b) => b.getAttribute('aria-label') ?? b.title)`,
    ),
    ['new', 'import', 'export library'],
    'the header holds what acts on no row',
  )
  for (const name of ['DX Piano 01', 'SyncLead', 'Init']) {
    await click(entry(name))
    await until(
      `${name} in the cell`,
      async () => (await cellName()) === name || null,
    )
    assert.ok(await isOpen(INST_LIB), `the Library stays open after ${name}`)
    assert.equal(await currentName(), name, 'its row is marked current')
  }
  assert.deepEqual(
    await js(
      `[...${currentRow(INST_LIB)}.querySelectorAll('button')].map((b) => b.getAttribute('aria-label'))`,
    ),
    ['play', 'rename', 'duplicate', 'export', 'daw clip', 'share link'],
    'every instrument action on its row',
  )
  // a row that is not the edited sound acts on its library entry; the cell keeps its sound
  const libraryNames = () =>
    js(
      `[...document.querySelectorAll('#browser .instrument-entry a')].map((a) => a.textContent)`,
    )
  const row = (name) =>
    `[...document.querySelectorAll('#browser nav.instrument-entry')].find((n) => n.querySelector('a').textContent === ${JSON.stringify(name)})`
  await js(`window.prompt = (_, d) => d`)
  await clickRow(row('SyncLead'), 'duplicate')
  await until(
    'SyncLead copied',
    async () => (await libraryNames()).includes('SyncLead (2)') || null,
  )
  assert.equal(
    await cellName(),
    'Init',
    'a copy of another row leaves the cell',
  )
  await js(`window.prompt = () => 'Sync Copy'`)
  await clickRow(row('SyncLead (2)'), 'rename')
  await until(
    'the copy renamed',
    async () => (await libraryNames()).includes('Sync Copy') || null,
  )
  assert.equal(await cellName(), 'Init', 'renaming another row leaves the cell')
  const libDownloads = join(work, 'library-downloads')
  mkdirSync(libDownloads, { recursive: true })
  await cdp('Browser.setDownloadBehavior', {
    behavior: 'allow',
    downloadPath: libDownloads,
  })
  await clickRow(row('Sync Copy'), 'export')
  await until('the row exported', () =>
    Promise.resolve(
      readdirSync(libDownloads).some((n) => n.endsWith('.dmp')) || null,
    ),
  )
  await cdp('Browser.setDownloadBehavior', { behavior: 'default' })
  // ✚ in the header: a new instrument the selected cell then plays, the Library still open
  await js(`window.prompt = () => 'Fresh One'`)
  await click(
    `document.querySelector('#browser > nav .toolbar button[aria-label="new"]')`,
  )
  await until(
    'the new instrument in the cell',
    async () => (await cellName()) === 'Fresh One' || null,
  )
  assert.ok(await isOpen(INST_LIB), 'new leaves the Library open')
  // ⧉ on the edited sound's row copies the saved instrument, never the cell's unsaved edits
  const setTl = (v) =>
    js(
      `(() => { const r = document.querySelectorAll('.channel .operator')[3].querySelectorAll('input[type=range]')[2]; Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(r, '${v}'); r.dispatchEvent(new Event('input', { bubbles: true })) })()`,
    )
  await setTl(99)
  await until(
    'Fresh One edited',
    async () => (await cellName()) !== 'Fresh One' || null,
  )
  await js(`window.prompt = (_, d) => d`)
  await clickRow(currentRow(INST_LIB), 'duplicate')
  const withCopy = await until('the copy saved', async () => {
    const s = JSON.parse(await js(`localStorage.getItem(${SK.lastState})`))
    return Object.values(s.library).some((e) => e.name === 'Fresh One (2)')
      ? s
      : null
  })
  const byName = (n) =>
    Object.entries(withCopy.library).find(([, e]) => e.name === n)
  assert.deepEqual(
    byName('Fresh One (2)')[1].instrument,
    byName('Fresh One')[1].instrument,
    'the copy is the saved sound, not the edit',
  )
  const { sid: eSid, cid: eCid } = withCopy.selection[0]
  assert.equal(
    withCopy.patches[withCopy.pid].scenes[eSid].channels[eCid].origin,
    byName('Fresh One')[0],
    'the cell keeps its instrument',
  )
  assert.ok((await cellName()).endsWith('(*)'), 'and its unsaved edit')
  // a double click over an edit applies once, asks nothing and closes; one Ctrl+Z brings the edit back
  const dbl = async (name) => {
    await js(`${entry(name)}.scrollIntoView({ block: 'center' })`)
    await doubleClick(entry(name))
  }
  await js(
    `window.__asked = 0; window.confirm = () => { window.__asked++; return false }`,
  )
  const saved = () => js(`JSON.parse(localStorage.getItem(${SK.lastState}))`)
  const beforeDbl = await saved()
  await dbl('SyncLead')
  await until(
    'SyncLead by a double click',
    async () => (await cellName()) === 'SyncLead' || null,
  )
  await until(
    'a double click closes the Library',
    async () => !(await isOpen(INST_LIB)) || null,
  )
  assert.equal(await js('window.__asked'), 0, 'a double click asks nothing')
  await ctrl('z')
  await until('one Ctrl+Z undoes the double click', async () => {
    const s = await saved()
    return JSON.stringify(s.patches) === JSON.stringify(beforeDbl.patches)
      ? true
      : null
  })
  assert.ok((await cellName()).endsWith('(*)'), 'the edit is back')
  await js(`window.confirm = () => true`)
  await openLibrary(INST_LIB)
  await dbl('SyncLead')
  await until(
    'SyncLead again',
    async () => (await cellName()) === 'SyncLead' || null,
  )
  await openLibrary(INST_LIB)
  await click(
    `document.querySelector('#browser .browser-tabs a[data-tab="patch"]')`,
  )
  await click(`document.querySelectorAll('#browser td.cell')[0]`)
  assert.ok(await isOpen(INST_LIB), 'Copy from Patch leaves it open too')
  const pressEscape = async () => {
    for (const type of ['keyDown', 'keyUp'])
      await cdp('Input.dispatchKeyEvent', {
        type,
        key: 'Escape',
        code: 'Escape',
        windowsVirtualKeyCode: 27,
      })
  }
  await pressEscape()
  await until(
    'Escape back on Instruments',
    async () => (await activeTab()) === 'instruments' || null,
  )
  assert.ok(await isOpen(INST_LIB), 'the first Escape only leaves the tab')
  await pressEscape()
  await until('Escape closes it', async () => !(await isOpen(INST_LIB)) || null)
  // the picker groups the factory by category, yours last, and ↓ on it changes the sound
  const PICKER = `document.querySelector('section.instrument nav.section-bar > select')`
  const groups = await js(
    `[...${PICKER}.querySelectorAll('optgroup')].map((g) => g.label)`,
  )
  assert.ok(groups.length > 1, `grouped by category: ${groups}`)
  await js(`${PICKER}.focus()`)
  const before = await js(`${PICKER}.selectedIndex`)
  for (const type of ['keyDown', 'keyUp'])
    await cdp('Input.dispatchKeyEvent', {
      type,
      key: 'ArrowDown',
      code: 'ArrowDown',
      windowsVirtualKeyCode: 40,
    })
  const after = await until('↓ moves the picker', async () => {
    const i = await js(`${PICKER}.selectedIndex`)
    return i !== before ? i : null
  })
  assert.equal(after, before + 1, 'one step down')
  assert.equal(
    await cellName(),
    await js(`${PICKER}.selectedOptions[0].textContent`),
    'the cell plays the instrument ↓ picked',
  )
  ok(
    'Instrument Library: a pick loads the sound and stays open (three in a row, Copy from Patch too), its row marked and holding every instrument action; another row duplicates, renames and exports its own entry; ✚ makes one the cell plays; Escape goes back to Instruments, then closes; the picker is grouped by category and ↓ changes the sound live',
  )
}

// a double click in the Instrument Library sends the module what one click sends, nothing twice
{
  const fake = await cdp('Page.addScriptToEvaluateOnNewDocument', {
    source: `(() => {
      window.__sent = []
      const out = { id: 'pout', name: 'Preset Out', state: 'connected', connection: 'open', type: 'output', send(d) { window.__sent.push(Array.from(d)) }, open: async () => out, close: async () => out, addEventListener() {}, removeEventListener() {} }
      const ma = { inputs: new Map(), outputs: new Map([['pout', out]]), sysexEnabled: true, onstatechange: null, addEventListener() {}, removeEventListener() {} }
      navigator.requestMIDIAccess = async () => ma
    })()`,
  })
  await open(null)
  await js(
    `localStorage.setItem(${JSON.stringify(STORAGE_KEY.midiOutId)}, 'pout')`,
  )
  await reloaded(
    () => cdp('Page.reload'),
    'the editor with the fake MIDI Out',
    `!!document.querySelector('button[title="${TITLE.browse}"]')`,
  )
  const entry = (name) =>
    `document.querySelector('#browser .instrument-entry a[data-name=${JSON.stringify(name)}]')`
  const sentBy = async (action) => {
    await drainWire(js, 'window.__sent.length', {
      what: 'before a pick',
      sends: false,
    })
    await js('window.__sent = []')
    await action()
    await drainWire(js, 'window.__sent.length', { what: 'a pick', sends: true })
    return js('window.__sent')
  }
  await openLibrary(INST_LIB)
  const once = await sentBy(() => click(entry('SyncLead')))
  assert.ok(once.length > 0, 'fixture: a pick reaches the module')
  await sentBy(() => click(entry('Init')))
  const twice = await sentBy(async () => {
    await js(`${entry('SyncLead')}.scrollIntoView({ block: 'center' })`)
    await doubleClick(entry('SyncLead'))
  })
  assert.deepEqual(twice, once, 'a double click sends what one click sends')
  assert.ok(!(await isOpen(INST_LIB)), 'and closes the Library')
  await cdp('Page.removeScriptToEvaluateOnNewDocument', {
    identifier: fake.identifier,
  })
  ok(
    `Instrument Library double click: ${once.length} MIDI messages, the same as one click, and the Library closes`,
  )
}

// every instrument <select> in the editor groups the factory by category, yours last
{
  const categories = factoryCategories(FACTORY_JSON)
  await open(null)
  await openLibrary(INST_LIB)
  await js(`window.prompt = () => 'Mine'`)
  await headerAction(INST_LIB, 'new')
  await until(
    'Mine in the library',
    async () =>
      (await js(
        `Object.values(JSON.parse(localStorage.getItem(${SK.lastState})).library).some((e) => e.name === 'Mine')`,
      )) || null,
  )
  await closeLibrary(INST_LIB)
  // [options seen, mislabelled] per select listing library instruments
  const sweep = () =>
    js(`(() => {
      const lib = JSON.parse(localStorage.getItem(${SK.lastState})).library
      const cats = ${JSON.stringify(categories)}
      const want = (id) => lib[id].system ? (cats[id] ?? null) : ${JSON.stringify(YOUR_INSTRUMENTS)}
      return [...document.querySelectorAll('select')]
        .filter((s) => [...s.options].some((o) => o.value in lib))
        .map((s) => {
          const opts = [...s.options].filter((o) => o.value in lib)
          const bad = opts.filter((o) => (o.parentElement.tagName === 'OPTGROUP' ? o.parentElement.label : null) !== want(o.value))
          return [s.getAttribute('aria-label'), opts.length, bad.slice(0, 3).map((o) => o.textContent + ' in ' + (o.parentElement.label ?? 'no group'))]
        })
    })()`)
  const libSize = await js(
    `Object.keys(JSON.parse(localStorage.getItem(${SK.lastState})).library).length`,
  )
  const onPatch = await sweep()
  assert.deepEqual(
    onPatch.map(([label]) => label),
    ['instrument'],
    'the Patch page has one: the Instrument bar',
  )
  await cdp('Page.navigate', { url: `${ORIGIN}/system#admin` })
  await until('the bank panel', () =>
    js(`document.querySelectorAll('.bank-slot').length || null`),
  )
  await unfold()
  const slots = await js(`document.querySelectorAll('.bank-slot').length`)
  // the editor stays mounted, hidden, beside the System page
  const onSystem = (await sweep()).filter(([label]) => label !== 'instrument')
  assert.deepEqual(
    onSystem.map(([label]) => label),
    Array.from({ length: slots }, (_, i) => `Bank position ${i + 1}`),
    'the System page has one per bank slot',
  )
  for (const [, n, bad] of [...onPatch, ...onSystem]) {
    assert.equal(n, libSize, 'every library instrument is listed')
    assert.deepEqual(bad, [], 'each sits in its category group')
  }
  ok(
    `instrument selects: ${onPatch.length + onSystem.length} (bar + ${slots} bank slots), all grouped by category, yours last`,
  )
}

// every file the editor writes, measured on disk, then read back in through the page
{
  await open(null)
  await js(`window.prompt = (_, d) => d; window.confirm = () => true`)
  const saved = () =>
    until('the saved state', () =>
      js(`localStorage.getItem(${SK.lastState})`),
    ).then(JSON.parse)
  const sound = ({ origin: _o, ...inst }) => inst
  const downloads = join(work, 'downloads')
  mkdirSync(downloads, { recursive: true })
  await cdp('Browser.setDownloadBehavior', {
    behavior: 'allow',
    downloadPath: downloads,
  })
  const kept = join(work, 'downloaded')
  mkdirSync(kept, { recursive: true })
  // each file is moved out, so the next download cannot delete one a later step still reads
  const download = async (what, action) => {
    for (const f of readdirSync(downloads)) rmSync(join(downloads, f))
    await action()
    const got = await until(`${what} on disk`, async () => {
      const done = readdirSync(downloads).filter(
        (n) => !n.endsWith('.crdownload'),
      )
      return done.length === 1 ? done[0] : null
    })
    renameSync(join(downloads, got), join(kept, got))
    return join(kept, got)
  }
  await cdp('Page.setInterceptFileChooserDialog', { enabled: true })
  const choose = async (what, action, files) => {
    const opened = new Promise((resolve) => {
      const on = (m) => {
        const d = JSON.parse(m.data)
        if (d.method !== 'Page.fileChooserOpened') return
        ws.removeEventListener('message', on)
        resolve(d.params)
      }
      ws.addEventListener('message', on)
    })
    await action()
    const { backendNodeId } = await until(`the file chooser for ${what}`, () =>
      Promise.race([opened, sleep(100).then(() => null)]),
    )
    await cdp('DOM.setFileInputFiles', { backendNodeId, files })
  }
  // what the bars held: import in a Library's header, the rest on the current row
  const libraryOf = { instrument: INST_LIB, patch: PATCH_LIB }
  const act = (panel, label) =>
    label === 'import'
      ? headerAction(libraryOf[panel], label)
      : currentAction(libraryOf[panel], label)

  // one sample of each import format, all at once: each lands in the library as it reads
  const samples = Object.entries(SAMPLE_FILES).map(([ext, bytes]) => {
    const path = join(work, `Sample ${ext}.${ext}`)
    writeFileSync(path, bytes)
    return [ext, path, readInstrumentFile(path, bytes).instrument]
  })
  await choose(
    'instrument import',
    () => act('instrument', 'import'),
    samples.map(([, p]) => p),
  )
  const afterSamples = await until(
    'the four samples in the library',
    async () => {
      const s = await saved()
      return samples.every(([ext]) =>
        Object.values(s.library).some((e) => e.name === `Sample ${ext}`),
      )
        ? s
        : null
    },
  )
  for (const [ext, , inst] of samples)
    assert.deepEqual(
      Object.values(afterSamples.library).find(
        (e) => e.name === `Sample ${ext}`,
      ).instrument,
      inst,
      `the .${ext} sample imports as its reader reads it`,
    )

  // a cell with unsaved edits exports as one .dmp that reads back to exactly that sound
  await js(
    `(() => { const s = document.querySelector('section.instrument nav.section-bar > select'); const v = [...s.options].find((o) => o.textContent === 'Sample tfi').value; Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, 'value').set.call(s, v); s.dispatchEvent(new Event('change', { bubbles: true })) })()`,
  )
  await js(
    `(() => { const r = document.querySelectorAll('.channel .operator')[1].querySelectorAll('input[type=range]')[2]; Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(r, '44'); r.dispatchEvent(new Event('input', { bubbles: true })) })()`,
  )
  const edited = await until('A1 edited', async () => {
    const s = await saved()
    const ch = s.patches[s.pid].scenes[0].channels[0]
    const tfi = Object.values(s.library).find((e) => e.name === 'Sample tfi')
    return ch.origin === tfi.id &&
      JSON.stringify(sound(ch)) !== JSON.stringify(tfi.instrument)
      ? ch
      : null
  })
  const dmpPath = await download('the instrument .dmp', () =>
    act('instrument', 'export'),
  )
  assert.equal(
    dmpPath.split('/').pop(),
    'Sample tfi (-).dmp',
    'named after the cell, * made file-safe',
  )
  const dmpBytes = readFileSync(dmpPath)
  assert.deepEqual(
    [...dmpBytes],
    writeDmp(sound(edited)),
    'the file is writeDmp of the edited cell',
  )
  assert.deepEqual(
    readDmp(dmpBytes),
    sound(edited),
    'and reads back to the same sound',
  )
  // its DAW clip: the same sound's live stream, named like the .dmp
  const instClip = await download('the instrument DAW clip', () =>
    act('instrument', 'daw clip'),
  )
  assert.equal(instClip.split('/').pop(), 'Sample tfi (-) (DAW recall).mid')
  assert.deepEqual(
    [...readFileSync(instClip)],
    [
      ...encodeRecallClip(
        instrumentRecallMessages(sound(edited)),
        'Sample tfi (*)',
      ),
    ],
    'the instrument row downloads the recall clip of the edited cell',
  )
  // a row that is not the cell's: the clip of the entry as stored, named after it
  const other = Object.values((await saved()).library).find(
    (e) => e.name.startsWith('Sample ') && e.name !== 'Sample tfi',
  )
  const otherRow = `[...document.querySelectorAll('${INST_LIB} nav.instrument-entry:not(.current)')].find((n) => n.querySelector('a').textContent === ${JSON.stringify(other.name)})`
  const otherClip = await download('a library row DAW clip', async () => {
    await openLibrary(INST_LIB)
    await clickRow(otherRow, 'daw clip')
    await closeLibrary(INST_LIB)
  })
  assert.equal(otherClip.split('/').pop(), `${other.name} (DAW recall).mid`)
  assert.deepEqual(
    [...readFileSync(otherClip)],
    [
      ...encodeRecallClip(
        instrumentRecallMessages(other.instrument),
        other.name,
      ),
    ],
    "a row that is not the cell's downloads the clip of its stored sound",
  )

  // the patch, out to a file and back in as a new patch with the same cells
  const before = await saved()
  const patchPath = await download('the patch file', () =>
    act('patch', 'export'),
  )
  assert.equal(patchPath.split('/').pop(), 'Init.json')
  const patchClip = await download('the patch DAW clip', () =>
    act('patch', 'daw clip'),
  )
  assert.equal(patchClip.split('/').pop(), 'Init (DAW recall).mid')
  assert.deepEqual(
    [...readFileSync(patchClip)],
    [
      ...encodeRecallClip(
        patchRecallMessages(before.patches[before.pid]),
        'Init',
      ),
    ],
    'the patch row downloads the recall clip of the patch as saved',
  )
  const patchFile = JSON.parse(readFileSync(patchPath, 'utf8'))
  assert.equal(patchFile.kind, PATCH_FILE_KIND)
  assert.equal(patchFile.version, CURRENT)
  assert.deepEqual(
    patchFile.patch,
    before.patches[before.pid],
    'the file holds the patch as saved',
  )
  assert.deepEqual(
    Object.keys(patchFile.sources).sort(),
    [
      ...new Set(
        patchFile.patch.scenes.flatMap((s) => s.channels.map((c) => c.origin)),
      ),
    ].sort(),
    'and the library sounds of its cells',
  )
  await choose('patch import', () => act('patch', 'import'), [patchPath])
  const imported = await until('the imported patch selected', async () => {
    const s = await saved()
    return s.pid !== before.pid ? s : null
  })
  const copy = imported.patches[imported.pid]
  assert.equal(copy.name, 'Init (2)', 'imported under a free name')
  assert.deepEqual(
    copy.scenes,
    patchFile.patch.scenes,
    'same cells, same origins in the same editor',
  )
  assert.deepEqual(copy.routing, patchFile.patch.routing)
  assert.equal(
    Object.keys(imported.library).length,
    Object.keys(before.library).length,
    'importing into the editor it came from adds no library entries',
  )

  // the whole library as a zip: one .dmp per entry, each the entry's sound
  await click(`document.querySelector('button[title="${TITLE.browse}"]')`)
  const zipPath = await download('the library zip', () =>
    click(
      `document.querySelector('#browser button[aria-label="export library"]')`,
    ),
  )
  await click(`document.querySelector('#browser [title="Close"]')`)
  const reader = new zip.ZipReader(
    new zip.Uint8ArrayReader(readFileSync(zipPath)),
  )
  const entries = await reader.getEntries()
  const zipped = await Promise.all(
    entries.map(async (e) => [
      e.filename,
      readDmp(await e.getData(new zip.Uint8ArrayWriter())),
    ]),
  )
  await reader.close()
  const lib = Object.values(imported.library)
  assert.equal(zipped.length, lib.length, 'one file per library entry')
  assert.equal(
    new Set(zipped.map(([n]) => n)).size,
    zipped.length,
    'no two files share a name',
  )
  assert.ok(
    zipped.every(([n]) => /^[^\\/:*?"<>|]+\.dmp$/.test(n)),
    'every name is file-safe',
  )
  // field order differs between readers; the sound does not
  const canon = (v) =>
    Array.isArray(v)
      ? v.map(canon)
      : v && typeof v === 'object'
        ? Object.fromEntries(
            Object.keys(v)
              .sort()
              .map((k) => [k, canon(v[k])]),
          )
        : v
  const key = (i) => JSON.stringify(canon(i))
  assert.deepEqual(
    zipped.map(([, i]) => key(i)).sort(),
    lib.map((e) => key(e.instrument)).sort(),
    'the zip holds exactly the library sounds',
  )
  // and back in: every one is already there, so nothing is added
  const unzipped = join(work, 'unzipped')
  mkdirSync(unzipped, { recursive: true })
  const reread = new zip.ZipReader(
    new zip.Uint8ArrayReader(readFileSync(zipPath)),
  )
  const paths = []
  for (const e of await reread.getEntries()) {
    const path = join(unzipped, e.filename)
    writeFileSync(path, await e.getData(new zip.Uint8ArrayWriter()))
    paths.push(path)
  }
  await reread.close()
  await choose('re-import of the zip', () => act('instrument', 'import'), paths)
  await sleep(1500)
  assert.equal(
    Object.keys((await saved()).library).length,
    lib.length,
    'importing the exported library adds nothing',
  )

  // the backup on System holds the saved state; restore brings it back after a change
  const toSystem = async () => {
    await toView('System')
    await unfold()
    await until('the Editor backup panel', () =>
      js(`!!document.querySelector('.editor-data button') || null`),
    )
    await js(`window.prompt = (_, d) => d; window.confirm = () => true`)
  }
  const state = await saved()
  await toSystem()
  const backupPath = await download('the backup', () =>
    click(
      `[...document.querySelectorAll('.editor-data button')].find((b) => b.textContent === 'Back up')`,
    ),
  )
  assert.match(backupPath.split('/').pop(), /^backup-\d{4}-\d{2}-\d{2}\.json$/)
  const backup = JSON.parse(readFileSync(backupPath, 'utf8'))
  assert.deepEqual(
    backup.patches,
    state.patches,
    'the backup holds every patch',
  )
  assert.deepEqual(backup.library, state.library, 'and the library')
  assert.deepEqual(backup.bank, state.bank, 'and the instrument bank')
  await toView('Editor')
  await js(`window.prompt = (_, d) => d`)
  await act('patch', 'duplicate')
  await until('a third patch', async () =>
    Object.keys((await saved()).patches).length === 3 ? true : null,
  )
  await toSystem()
  // a restore reloads the page
  await reloaded(
    () =>
      choose(
        'restore',
        () =>
          click(
            `[...document.querySelectorAll('.editor-data button')].find((b) => b.textContent === 'Restore…')`,
          ),
        [backupPath],
      ),
    'the editor after the restore',
    `document.readyState === 'complete' && !!document.querySelector('.app-header')`,
  )
  const restored = await until('the restored state', async () => {
    const s = await saved()
    return Object.keys(s.patches).length === 2 ? s : null
  })
  assert.deepEqual(
    restored.patches,
    backup.patches,
    'restore brings every patch back',
  )
  assert.deepEqual(restored.library, backup.library, 'and the library')
  assert.deepEqual(restored.bank, backup.bank, 'and the bank')
  // broken files: the page says which file and why, and nothing changes
  const notice = () =>
    js(
      `(() => { const n = document.querySelector('.say-notice'); return n && [n.classList.contains('error'), n.querySelector('span').textContent] })()`,
    )
  const dismiss = () =>
    js(`document.querySelector('.say-notice button')?.click()`)
  const broken = (name, text) => {
    const path = join(work, name)
    writeFileSync(path, text)
    return path
  }
  const unchanged = JSON.stringify(restored)
  await toSystem()
  for (const [where, name, text, reason] of [
    ['backup', 'notes.json', '{"a":', 'Not a valid JSON file.'],
    ['backup', 'list.json', '[1,2]', 'Not an editor backup.'],
  ]) {
    await dismiss()
    await choose(
      where,
      () =>
        click(
          `[...document.querySelectorAll('.editor-data button')].find((b) => b.textContent === 'Restore…')`,
        ),
      [broken(name, text)],
    )
    assert.deepEqual(await until(`the ${name} notice`, notice), [
      true,
      `${name}: ${reason}`,
    ])
  }
  await toView('Editor')
  await until('the editor', () =>
    js(`!!document.querySelector('section.patch nav.section-bar') || null`),
  )
  for (const [name, text, reason] of [
    [
      'half.json',
      JSON.stringify(patchFile).slice(0, 200),
      'Not a valid JSON file.',
    ],
    [
      'other.json',
      JSON.stringify({ kind: 'something', version: CURRENT }),
      'Not a CV2612 patch file.',
    ],
    [
      'future.json',
      JSON.stringify({ ...patchFile, version: CURRENT + 1 }),
      `Saved by editor version ${CURRENT + 1}; this one reads ${CURRENT}.`,
    ],
    [
      'holes.json',
      JSON.stringify({
        ...patchFile,
        patch: { ...patchFile.patch, scenes: [] },
      }),
      'The patch file is incomplete or corrupt.',
    ],
  ]) {
    await dismiss()
    await choose('patch import', () => act('patch', 'import'), [
      broken(name, text),
    ])
    assert.deepEqual(await until(`the ${name} notice`, notice), [
      true,
      `${name}: ${reason}`,
    ])
  }
  for (const [name, bytes] of [
    ['cut.dmp', SAMPLE_FILES.dmp.slice(0, 10)],
    ['noise.tfi', new Uint8Array(7)],
    ['photo.png', new Uint8Array([137, 80, 78, 71])],
  ]) {
    await dismiss()
    const path = join(work, name)
    writeFileSync(path, bytes)
    await choose('instrument import', () => act('instrument', 'import'), [path])
    const [isError, text] = await until(`the ${name} notice`, notice)
    assert.ok(
      isError && text.startsWith(`${name}: `),
      `${name}: an error naming the file, got ${text}`,
    )
  }
  assert.equal(
    JSON.stringify(await saved()),
    unchanged,
    'no broken file changed anything',
  )

  // a patch from another editor: its sounds join the library, under free names, and are selectable
  const foreign = structuredClone(patchFile)
  const theirs = {
    ...patchFile.patch.scenes[0].channels[0],
    origin: 'their-id',
  }
  const { origin: _drop, ...theirSound } = {
    ...theirs,
    al: (theirs.al + 1) % 8,
    fb: 7,
  }
  foreign.patch.scenes[2].channels[3] = { ...theirSound, origin: 'their-id' }
  foreign.patch.scenes[3].channels[5] = { ...theirSound, origin: 'their-id' }
  foreign.sources['their-id'] = { name: 'Sample tfi', instrument: theirSound }
  await dismiss()
  await choose('patch import', () => act('patch', 'import'), [
    broken('Their set.json', JSON.stringify(foreign)),
  ])
  const [isError, said] = await until('the import notice', notice)
  assert.equal(isError, false)
  assert.equal(
    said,
    `Imported patch: Init (3); added to your library: Sample tfi (2)`,
    'names the patch and the new sound',
  )
  const after = await saved()
  const added = Object.values(after.library).filter(
    (e) => !(e.id in restored.library),
  )
  assert.equal(added.length, 1, 'one new sound, once, though two cells use it')
  assert.equal(
    added[0].name,
    'Sample tfi (2)',
    'same name, different sound: a free name, the old one untouched',
  )
  assert.deepEqual(added[0].instrument, theirSound)
  const cells = after.patches[after.pid].scenes
  assert.equal(cells[2].channels[3].origin, added[0].id)
  assert.equal(cells[3].channels[5].origin, added[0].id)
  assert.ok(
    await js(
      `[...document.querySelector('section.instrument nav.section-bar > select').options].some((o) => o.textContent === 'Sample tfi (2)')`,
    ),
    'the new sound is in the instrument list',
  )
  await cdp('Page.setInterceptFileChooserDialog', { enabled: false })
  // two cells: the picker loads into both, then names what they share; an edit lands in both
  const pickCell = async (sid, cid, modifiers) => {
    const { x, y } = await js(
      `(() => { const c = document.querySelectorAll('.instruments-matrix tbody tr')[${sid}].querySelectorAll('td.cell')[${cid}]; c.scrollIntoView({ block: 'center' }); const r = c.getBoundingClientRect(); return { x: r.x + 20, y: r.y + r.height / 2 } })()`,
    )
    await cdp('Input.dispatchMouseEvent', {
      type: 'mouseMoved',
      x,
      y,
      modifiers,
    })
    for (const type of ['mousePressed', 'mouseReleased']) {
      await cdp('Input.dispatchMouseEvent', {
        type,
        x,
        y,
        button: 'left',
        clickCount: 1,
        modifiers,
      })
      await sleep(50)
    }
  }

  await js(`document.querySelector('#browser [title="Close"]')?.click()`)
  await until('the matrix uncovered', () =>
    js(`!document.querySelector('#browser') || null`),
  )
  await js(`window.confirm = () => true`)
  await pickCell(1, 1, 0)
  await pickCell(2, 2, 2)
  const picker = `document.querySelector('section.instrument nav.section-bar > select')`
  const pickerText = () => js(`${picker}.selectedOptions[0]?.textContent`)
  await until('two cells selected', async () =>
    (await saved()).selection.length === 2 ? true : null,
  )
  await js(
    `(() => { const s = ${picker}; const v = [...s.options].find((o) => o.textContent === 'DX Piano 01').value; Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, 'value').set.call(s, v); s.dispatchEvent(new Event('change', { bubbles: true })) })()`,
  )
  const both = async () => {
    const s = await saved()
    return [
      s.patches[s.pid].scenes[1].channels[1],
      s.patches[s.pid].scenes[2].channels[2],
    ]
  }
  await until(
    'both cells loaded',
    async () =>
      (await both()).every(
        (c) => (afterSamples.library[c.origin]?.name ?? '') === 'DX Piano 01',
      ) || null,
  )
  assert.equal(
    await pickerText(),
    'DX Piano 01',
    'two cells from one instrument show its name, not —',
  )
  await js(
    `(() => { const r = document.querySelectorAll('.channel .operator')[1].querySelectorAll('input[type=range]')[2]; Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(r, '33'); r.dispatchEvent(new Event('input', { bubbles: true })) })()`,
  )
  await until('the edit in both cells', async () => {
    const [a, b] = (await both()).map(({ origin, ...sound }) => sound)
    const lib = Object.values((await saved()).library).find(
      (e) => e.name === 'DX Piano 01',
    ).instrument
    return JSON.stringify(a) === JSON.stringify(b) &&
      JSON.stringify(a) !== JSON.stringify(lib) &&
      a.operators.some((o) => o.tl === 33)
      ? true
      : null
  })
  await pickCell(3, 4, 2)
  assert.equal(await pickerText(), '—', 'a mix of instruments shows —')
  await pickCell(0, 0, 0)
  // Ctrl+C copies the edited cell, unsaved edits included; Ctrl+V fills every selected cell
  const cell = (s, sid, cid) => s.patches[s.pid].scenes[sid].channels[cid]
  await pickCell(1, 1, 0)
  await dismiss()
  await ctrl('c')
  assert.deepEqual(
    await until('the copy notice', notice),
    [false, 'Copied DX Piano 01 (*)'],
    'names what was copied, edits marked',
  )
  const source = cell(await saved(), 1, 1)
  // a slider keeps focus after an edit: Ctrl+V must still reach the cells
  await pickCell(3, 0, 0)
  await pickCell(2, 5, 2)
  await dismiss()
  await js(`document.querySelector('.channel .slider input').focus()`)
  assert.equal(await js(`document.activeElement.type`), 'range')
  await ctrl('v')
  assert.deepEqual(await until('the paste notice', notice), [
    false,
    'Pasted into 2 cells',
  ])
  await until('both cells hold the copy', async () => {
    const s = await saved()
    return (
      [cell(s, 3, 0), cell(s, 2, 5)].every(
        (c) => JSON.stringify(c) === JSON.stringify(source),
      ) || null
    )
  })
  // Escape goes back to one cell, the last one clicked
  const press = async (k) => {
    for (const type of ['keyDown', 'keyUp'])
      await cdp('Input.dispatchKeyEvent', {
        type,
        key: k,
        code: k,
        windowsVirtualKeyCode: 27,
      })
  }
  await pickCell(1, 1, 0)
  await pickCell(2, 2, 2)
  await pickCell(0, 4, 2)
  await until('three cells selected', async () =>
    (await saved()).selection.length === 3 ? true : null,
  )
  await press('Escape')
  assert.deepEqual(
    await until('one cell after Escape', async () => {
      const sel = (await saved()).selection
      return sel.length === 1 ? sel : null
    }),
    [{ sid: 0, cid: 4 }],
    'Escape keeps the last cell clicked',
  )
  // the edited cell's scene row is tinted and its scene letter and voice number lit (in the primary colour, not bold), nothing else
  assert.match(THEME.primary, /^#[0-9a-f]{6}$/i, 'primary as #rrggbb')
  const PRIMARY_RGB = `rgb(${THEME.primary
    .slice(1)
    .match(/../g)
    .map((h) => Number.parseInt(h, 16))
    .join(', ')})`
  const lit = () =>
    js(
      `({ rows: [...document.querySelectorAll('.instruments-matrix tbody tr')].map((r) => r.classList.contains('current')), letter: [...document.querySelectorAll('.instruments-matrix td.scene button')].map((b) => getComputedStyle(b).color === '${PRIMARY_RGB}'), voices: [...document.querySelectorAll('.instruments-matrix thead button.voice')].map((b) => getComputedStyle(b).color === '${PRIMARY_RGB}') })`,
    )
  assert.deepEqual(
    await lit(),
    {
      rows: [true, false, false, false],
      letter: [true, false, false, false],
      voices: [false, false, false, false, true, false],
    },
    'scene A and voice 5 are lit for the cell A5',
  )
  // double-clicking a scene letter selects its six cells, a voice number its four; Ctrl adds
  const letter = (sid) =>
    `document.querySelectorAll('.instruments-matrix td.scene')[${sid}]`
  const voiceNumber = (cid) =>
    `document.querySelectorAll('.instruments-matrix thead button.voice')[${cid}]`
  const clickLetter = (sid, modifiers) =>
    doubleClick(`${letter(sid)}.querySelector('button')`, modifiers)
  const row = (sid) => [0, 1, 2, 3, 4, 5].map((cid) => ({ sid, cid }))
  const bySlot = (sel) =>
    [...sel].sort((a, b) => a.sid - b.sid || a.cid - b.cid)
  const rowOf = (s, sid) => s.patches[s.pid].scenes[sid].channels
  await pickCell(2, 3, 0)
  await clickLetter(1, 0)
  assert.deepEqual(
    bySlot((await saved()).selection),
    row(1),
    'double-clicking scene B selects its six cells and nothing else',
  )
  await clickLetter(3, 2)
  assert.deepEqual(
    bySlot((await saved()).selection),
    [...row(1), ...row(3)],
    'Ctrl+double-click on scene D adds its six cells to B',
  )
  const column = (cid) => [0, 1, 2, 3].map((sid) => ({ sid, cid }))
  await doubleClick(voiceNumber(2), 0)
  assert.deepEqual(
    bySlot((await saved()).selection),
    column(2),
    'double-clicking voice 3 selects its four cells and nothing else',
  )
  await doubleClick(voiceNumber(4), 2)
  assert.deepEqual(
    bySlot((await saved()).selection),
    bySlot([...column(2), ...column(4)]),
    'Ctrl+double-click on voice 5 adds its four cells to voice 3',
  )
  await clickLetter(1, 0)
  await clickLetter(3, 2)
  const beforePick = await saved()
  const pickName = await js(
    `[...${picker}.options].map((o) => o.textContent).find((n) => n !== '—' && !n.includes('DX Piano 01'))`,
  )
  await js(
    `(() => { const s = ${picker}; const v = [...s.options].find((o) => o.textContent === ${JSON.stringify(pickName)}).value; Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, 'value').set.call(s, v); s.dispatchEvent(new Event('change', { bubbles: true })) })()`,
  )
  const afterPick = await until('scenes B and D loaded', async () => {
    const s = await saved()
    return [...rowOf(s, 1), ...rowOf(s, 3)].every(
      (c) => s.library[c.origin]?.name === pickName,
    )
      ? s
      : null
  })
  const pickedSound = Object.values(afterPick.library).find(
    (e) => e.name === pickName,
  ).instrument
  for (const c of [...rowOf(afterPick, 1), ...rowOf(afterPick, 3)])
    assert.deepEqual(sound(c), pickedSound, `${pickName} as in the library`)
  for (const sid of [0, 2])
    assert.deepEqual(
      rowOf(afterPick, sid),
      rowOf(beforePick, sid),
      `the picker leaves scene ${'ABCD'[sid]} alone`,
    )
  // a cell's ⠿ dropped on a scene letter fills that scene, unsaved edits and all
  const dropOnLetter = async (from, sid, check) => {
    await js(
      `(() => { const dt = new DataTransfer(); window.__dt = dt; const fire = (el, type) => el.dispatchEvent(new DragEvent(type, { bubbles: true, cancelable: true, dataTransfer: dt })); const grip = document.querySelectorAll('.instruments-matrix tbody tr')[${from[0]}].querySelectorAll('td.cell')[${from[1]}].querySelector('.grip'); fire(grip, 'dragstart'); fire(${letter(sid)}.querySelector('button'), 'dragover') })()`,
    )
    await check?.()
    await js(
      `${letter(sid)}.querySelector('button').dispatchEvent(new DragEvent('drop', { bubbles: true, cancelable: true, dataTransfer: window.__dt }))`,
    )
    await sleep(200)
  }
  const c6 = cell(await saved(), 2, 5)
  assert.ok(
    afterPick.library[c6.origin] &&
      JSON.stringify(sound(c6)) !==
        JSON.stringify(afterPick.library[c6.origin].instrument),
    'C6 carries unsaved edits (the Ctrl+V above)',
  )
  // a drop over the edits in scene C asks nothing; one Ctrl+Z puts the scene back, edits included
  await js(
    `window.__asked = []; window.confirm = (m) => (window.__asked.push(m), false)`,
  )
  const beforeDrop = await saved()
  await dropOnLetter([1, 0], 2)
  await until(
    'scene C filled from B1',
    async () =>
      rowOf(await saved(), 2).every(
        (c) => JSON.stringify(c) === JSON.stringify(cell(beforeDrop, 1, 0)),
      ) || null,
  )
  assert.deepEqual(await js(`window.__asked`), [], 'the drop asks nothing')
  await ctrl('z')
  await until('Ctrl+Z puts scene C back', async () =>
    JSON.stringify((await saved()).patches) ===
    JSON.stringify(beforeDrop.patches)
      ? true
      : null,
  )
  const dragged = cell(await saved(), 2, 5)
  assert.ok(
    rowOf(beforeDrop, 0).some(
      (c) => JSON.stringify(c) !== JSON.stringify(dragged),
    ),
    'scene A holds something other than C6 before the drop',
  )
  await dropOnLetter([2, 5], 0, async () => {
    await until('the letter marked as a drop target', () =>
      js(`${letter(0)}.classList.contains('drop') || null`),
    )
    const r = await js(
      `(() => { const t = document.querySelector('.instruments-matrix').getBoundingClientRect(); return { x: t.x + scrollX, y: t.y + scrollY, width: t.width, height: t.height } })()`,
    )
    const shot = await cdp('Page.captureScreenshot', {
      format: 'png',
      clip: { ...r, scale: 1 },
    })
    if (process.env.SCENE_FILL_SHOT)
      writeFileSync(
        process.env.SCENE_FILL_SHOT,
        Buffer.from(shot.data, 'base64'),
      )
  })
  const afterDrop = await until('scene A filled from C6', async () => {
    const s = await saved()
    return rowOf(s, 0).every(
      (c) => JSON.stringify(c) === JSON.stringify(dragged),
    )
      ? s
      : null
  })
  for (const sid of [1, 2, 3])
    assert.deepEqual(
      rowOf(afterDrop, sid),
      rowOf(beforeDrop, sid),
      `the drop on A leaves scene ${'ABCD'[sid]} alone`,
    )
  assert.deepEqual(
    bySlot(afterDrop.selection),
    row(0),
    'the drop selects scene A',
  )
  assert.equal(
    await js(`${letter(0)}.classList.contains('drop')`),
    false,
    'the drop outline goes away after the drop',
  )
  // back to one cell off scene A: a click on a selected cell opens the browser
  await pickCell(2, 3, 0)
  // in a field that takes text, Ctrl+V is the field's
  await pickCell(0, 0, 0)
  const a1Before = JSON.stringify(cell(await saved(), 0, 0))
  await js(`${picker}.focus()`)
  await ctrl('v')
  await sleep(300)
  assert.equal(
    JSON.stringify(cell(await saved(), 0, 0)),
    a1Before,
    'Ctrl+V in the instrument picker leaves the cell alone',
  )
  await js(`document.activeElement.blur()`)
  // the grip under the pointer on the selected cell stays visible against the cell
  const a1 = `document.querySelectorAll('.instruments-matrix tbody tr')[0].querySelectorAll('td.cell')[0]`
  const g = await js(
    `(() => { const r = ${a1}.querySelector('.grip').getBoundingClientRect(); return { x: r.x + r.width / 2, y: r.y + r.height / 2 } })()`,
  )
  await cdp('Input.dispatchMouseEvent', { type: 'mouseMoved', x: g.x, y: g.y })
  await sleep(200)
  const [dots, cellBg, seen] = await js(
    `(() => { const c = ${a1}; const s = getComputedStyle(c.querySelector('.grip')); return [s.color, getComputedStyle(c).backgroundColor, s.opacity] })()`,
  )
  const rgb = (c) => c.match(/\d+/g).slice(0, 3).map(Number)
  const gap = Math.max(...rgb(dots).map((v, i) => Math.abs(v - rgb(cellBg)[i])))
  assert.ok(
    gap > 80 && Number(seen) === 1,
    `hovered grip ${dots} on the selected cell's ${cellBg}: they must differ`,
  )
  ok(
    'files round trip: 4 import formats, one .dmp, a patch, the library zip, backup and restore; Ctrl+C/Ctrl+V between cells, Escape back to one cell',
  )
}

// Live: off by default; on, every pick of a cell sends CC1 once, with its scene's W
{
  const fake = await cdp('Page.addScriptToEvaluateOnNewDocument', {
    source: `(() => {
      window.__cc1 = []
      window.__all = []
      const out = { id: 'fout', name: 'Live Out', state: 'connected', connection: 'open', type: 'output', send(d) { window.__all.push(Array.from(d)); if ((d[0] & 0xf0) === 0xb0 && d[1] === ${MOD_W_CC}) window.__cc1.push(Array.from(d)) }, open: async () => out, close: async () => out, addEventListener() {}, removeEventListener() {} }
      window.__other = []
      const other = { ...out, id: 'fother', name: 'Other Out', send(d) { window.__other.push(Array.from(d)) } }
      const ma = { inputs: new Map(), outputs: new Map([['fout', out], ['fother', other]]), sysexEnabled: true, onstatechange: null, addEventListener() {}, removeEventListener() {} }
      window.__plug = (on) => { out.state = on ? 'connected' : 'disconnected'; on ? ma.outputs.set('fout', out) : ma.outputs.delete('fout'); ma.onstatechange?.({ port: out }) }
      navigator.requestMIDIAccess = async () => ma
    })()`,
  })
  await open(null)
  const live = `document.querySelector('nav.section-bar button[aria-label="live"]')`
  const look = () =>
    js(
      `(() => { const b = ${live}; return { disabled: b.disabled, pressed: b.getAttribute('aria-pressed'), title: b.title } })()`,
    )
  const sent = () => js('window.__cc1')
  const key = async (k) => {
    for (const type of ['keyDown', 'keyUp'])
      await cdp('Input.dispatchKeyEvent', {
        type,
        key: k,
        code: k,
        windowsVirtualKeyCode: 27,
      })
  }
  const ALL = 'window.__all.length'
  // the queue drained; from: the CC1s (or `count`) must grow past it
  const settle = (what, { from, count = 'window.__cc1.length' } = {}) =>
    drainWire(js, count, { what, sends: from !== undefined, from })
  const pick = async (sid, cid, modifiers = 0) => {
    const { x, y } = await js(
      `(() => { const c = document.querySelectorAll('.instruments-matrix tbody tr')[${sid}].querySelectorAll('td.cell')[${cid}]; c.scrollIntoView({ block: 'center' }); const r = c.getBoundingClientRect(); return { x: r.x + 20, y: r.y + r.height / 2 } })()`,
    )
    for (const type of ['mouseMoved', 'mousePressed', 'mouseReleased'])
      await cdp('Input.dispatchMouseEvent', {
        type,
        x,
        y,
        button: 'left',
        modifiers,
        clickCount: type === 'mouseMoved' ? 0 : 1,
      })
    await until(`cell ${'ABCD'[sid]}${cid + 1} selected`, () =>
      js(
        `document.querySelectorAll('.instruments-matrix tbody tr')[${sid}].querySelectorAll('td.cell')[${cid}].classList.contains('active') || null`,
      ),
    )
  }
  assert.deepEqual(
    await look(),
    { disabled: true, pressed: 'false', title: TITLE.liveNoOut },
    'no MIDI Out: Live is there, off and disabled, and says why',
  )
  await selectOption(
    js,
    `document.querySelector('nav.midi select.out')`,
    'fout',
    'MIDI Out',
  )
  await until(
    'Live enabled by the MIDI Out',
    async () => (await look()).disabled === false || null,
  )
  assert.deepEqual(
    await look(),
    { disabled: false, pressed: 'false', title: TITLE.live },
    'a fresh profile starts with Live off',
  )
  for (const [sid, cid] of [
    [1, 1],
    [2, 2],
    [3, 0],
  ])
    await pick(sid, cid)
  await settle('cell clicks with Live off')
  assert.deepEqual(await sent(), [], 'Live off: cell clicks send no CC1')
  await click(live)
  await until('Live on', async () => (await look()).pressed === 'true' || null)
  await settle('Live on', { from: 0 })
  assert.deepEqual(
    await sent(),
    [[0xb0, MOD_W_CC, SCENE_W_CC[3]]],
    'switching Live on parks W on the selected scene (D), once',
  )
  // switching on says what Live does, once; a LIVE badge stays on every tab while it holds W
  const notices = () =>
    js(
      `[...document.querySelectorAll('.say-notice span')].map((s) => s.textContent)`,
    )
  const badge = () =>
    js(
      `(() => { const b = document.querySelector('.live-badge'); if (!b) return null; const r = b.getBoundingClientRect(); return { text: b.textContent, title: b.title, inView: r.width > 0 && r.top >= 0 && r.bottom <= innerHeight && r.right <= innerWidth } })()`,
    )
  const toTab = async (name) => {
    await js(
      `[...document.querySelectorAll('.app-header a[data-view]')].find((a) => a.textContent.trim() === ${JSON.stringify(name)}).click()`,
    )
    await settle(`the ${name} tab`)
  }
  const LIVE_BADGE = { text: 'LIVE', title: TITLE.liveBadge, inView: true }
  assert.deepEqual(
    await notices(),
    [TITLE.liveOn],
    'Live switched on: the notice says what it does',
  )
  for (const name of ['System', 'Manual', 'Editor']) {
    await toTab(name)
    await js('window.scrollTo(0, document.documentElement.scrollHeight)')
    await settle(`${name} scrolled`)
    assert.deepEqual(
      await badge(),
      LIVE_BADGE,
      `${name} tab, scrolled to the bottom: the LIVE badge is in view`,
    )
  }
  await toTab('System')
  await click(`document.querySelector('.live-badge')`)
  await until('the Live button focused from the badge', () =>
    js(`document.activeElement === ${live} || null`),
  )
  assert.equal(
    (await sent()).length,
    1,
    'a click on the badge sends nothing: it leads to the Live button',
  )
  // the notice blocks nothing, so an Escape the grid uses is the grid's: it trims the selection first
  await toTab('Editor')
  await pick(3, 1, 2)
  await key('Escape')
  await until('the Escape trimmed the selection to one cell', async () =>
    (await js(
      `document.querySelectorAll('.instruments-matrix td.cell.active').length`,
    )) === 1
      ? true
      : null,
  )
  assert.deepEqual(
    await notices(),
    [TITLE.liveOn],
    'the Escape that trimmed a two-cell selection left the Live notice up',
  )
  await settle('the Escape')
  // those two picks re-sent D; the checks below count CC1 from the one before them
  await js('window.__cc1.splice(1)')
  await key('Escape')
  await until('the Live notice closed by Escape', async () =>
    (await notices()).length === 0 ? true : null,
  )
  assert.equal(
    await js(
      `document.querySelectorAll('.instruments-matrix td.cell.active').length`,
    ),
    1,
    'the Escape that closed the notice left the selection alone',
  )
  // the PATCH knob may have taken W meanwhile: every pick takes it back, same scene or not
  await pick(3, 4)
  await settle('another cell of D', { from: 1 })
  assert.deepEqual(
    (await sent()).slice(1),
    [[0xb0, MOD_W_CC, SCENE_W_CC[3]]],
    'another cell of scene D re-sends D, exactly once',
  )
  for (const [sid, cid] of [
    [0, 1],
    [1, 5],
    [2, 0],
    [0, 3],
  ]) {
    const before = (await sent()).length
    await pick(sid, cid)
    await settle(`scene ${'ABCD'[sid]}`, { from: before })
    assert.deepEqual(
      (await sent()).slice(before),
      [[0xb0, MOD_W_CC, SCENE_W_CC[sid]]],
      `scene ${'ABCD'[sid]}: exactly one CC1 ${SCENE_W_CC[sid]}`,
    )
  }
  const once = async (what, sid, act) => {
    const before = (await sent()).length
    await act()
    await settle(what, { from: before })
    assert.deepEqual(
      (await sent()).slice(before),
      [[0xb0, MOD_W_CC, SCENE_W_CC[sid]]],
      `${what}: exactly one CC1 ${SCENE_W_CC[sid]} (scene ${'ABCD'[sid]})`,
    )
  }
  await once('a cell of scene B', 1, () => pick(1, 2))
  await once('another cell of scene B', 1, () => pick(1, 4))
  await once('the same cell B5 clicked again', 1, () => pick(1, 4))
  await until('the library opened by the second click', () =>
    js(`!!document.querySelector('#browser') || null`),
  )
  for (const type of ['keyDown', 'keyUp'])
    await cdp('Input.dispatchKeyEvent', {
      type,
      key: 'Escape',
      code: 'Escape',
      windowsVirtualKeyCode: 27,
    })
  await until('the library closed by Escape', () =>
    js(`!document.querySelector('#browser') || null`),
  )
  await once('back to A2', 0, () => pick(0, 1))
  await once('A4', 0, () => pick(0, 3))
  // the sounding scene's letter carries the ▶; with cells of several scenes, the last one clicked sounds
  const sounding = () =>
    js(
      `[...document.querySelectorAll('.instruments-matrix td.scene button')].map((b) => b.classList.contains('sounding'))`,
    )
  const selected = () =>
    js(
      `JSON.stringify([...document.querySelectorAll('.instruments-matrix td.cell')].map((c) => c.classList.contains('active')))`,
    )
  assert.deepEqual(
    await sounding(),
    [true, false, false, false],
    'scene A sounds and its letter says so',
  )
  const ctrlFrom = (await sent()).length
  await pick(3, 2, 2)
  await settle('ctrl+click D', { from: ctrlFrom })
  assert.deepEqual(
    [(await sent()).at(-1), await sounding()],
    [
      [0xb0, MOD_W_CC, SCENE_W_CC[3]],
      [false, false, false, true],
    ],
    'ctrl+click a cell of scene D: D sounds, A stays selected',
  )
  const ctrlBFrom = (await sent()).length
  await pick(1, 1, 2)
  await settle('ctrl+click B', { from: ctrlBFrom })
  assert.deepEqual(
    [(await sent()).at(-1), await sounding()],
    [
      [0xb0, MOD_W_CC, SCENE_W_CC[1]],
      [false, true, false, false],
    ],
    'then a cell of scene B: B sounds',
  )
  // a click on a letter plays that scene and leaves the selection alone
  const cellsBefore = await selected()
  const letterButton = (sid) =>
    `document.querySelectorAll('.instruments-matrix td.scene button')[${sid}]`
  for (const sid of [3, 0, 2]) {
    const before = (await sent()).length
    await click(letterButton(sid))
    await settle(`letter ${'ABCD'[sid]}`, { from: before })
    assert.deepEqual(
      [(await sent()).slice(before), await sounding(), await selected()],
      [
        [[0xb0, MOD_W_CC, SCENE_W_CC[sid]]],
        [0, 1, 2, 3].map((s) => s === sid),
        cellsBefore,
      ],
      `click on letter ${'ABCD'[sid]}: one CC1 ${SCENE_W_CC[sid]}, its ▶ lit, the cells selected as before`,
    )
  }
  // Escape and shift ranges re-send the followed cell's scene, B2; VERIFY and SAVE STATE send nothing
  const quiet = async (what, act) => {
    const before = (await sent()).length
    const lit = await sounding()
    await act()
    await settle(what)
    assert.deepEqual(
      [(await sent()).slice(before), await sounding()],
      [[], lit],
      `${what}: no CC1, the same letter lit`,
    )
  }
  await once('Escape back to the last cell clicked', 1, () => key('Escape'))
  assert.equal(
    await js(
      `document.querySelectorAll('.instruments-matrix td.cell.active').length`,
    ),
    1,
    'Escape left one cell',
  )
  await once('shift+click D5: a range from B2', 1, () => pick(3, 4, 8))
  await once('Escape', 1, () => key('Escape'))
  for (const title of ['Verify State Checksum', 'Save state to EEPROM'])
    await quiet(title, () =>
      click(`document.querySelector('a[title="${title}"]')`),
    )
  // a new receive channel: the module hears it first, then W on it
  const rc = getParamMidiCc('rc', 0, 0, 0)
  const rcSelect = `[...document.querySelectorAll('.dropdown')].find((d) => d.querySelector('label')?.textContent === 'rc').querySelector('select')`
  for (const [to, ch] of [
    [MidiChannelEnum.CH5, MidiChannelEnum.CH5],
    [MidiChannelEnum.OMNI, MidiChannelEnum.CH1],
    [MidiChannelEnum.CH10, MidiChannelEnum.CH10],
    [MidiChannelEnum.OMNI, MidiChannelEnum.CH1],
  ]) {
    const from = await js('window.__all.length')
    await js(
      `(() => { const s = ${rcSelect}; Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, 'value').set.call(s, '${to}'); s.dispatchEvent(new Event('change', { bubbles: true })) })()`,
    )
    await settle(`receive channel ${to}`, { from, count: ALL })
    assert.deepEqual(
      (await js('window.__all')).slice(from),
      [
        [0xb0 | rc.ch, rc.cc, to],
        [0xb0 | ch, MOD_W_CC, SCENE_W_CC[1]],
      ],
      `receive channel ${to}: the setting, then W on channel ${ch + 1}`,
    )
  }
  // SYNC: W is outside the CRC, so Live parks it again after the receive channel the sync sends
  const syncFrom = await js('window.__all.length')
  await click(`document.querySelector('a[title="Sync MIDI"]')`)
  await drainWire(js, ALL, { what: 'the SYNC', sends: true, from: syncFrom })
  const synced = (await js('window.__all')).slice(syncFrom)
  const rcAt = synced.findLastIndex(
    ([s, cc]) => s === (0xb0 | rc.ch) && cc === rc.cc,
  )
  const wAt = synced.findLastIndex(
    ([s, cc]) => (s & 0xf0) === 0xb0 && cc === MOD_W_CC,
  )
  assert.ok(rcAt >= 0, 'fixture: the SYNC sends the receive channel')
  assert.deepEqual(
    [synced[wAt], wAt > rcAt],
    [[0xb0 | MidiChannelEnum.CH1, MOD_W_CC, SCENE_W_CC[1]], true],
    'SYNC: W on scene B again, after the receive channel, on channel 1 (OMNI)',
  )
  // no MIDI Out: nothing sent and no letter; back, one CC1 for the scene selected meanwhile
  const before = (await sent()).length
  await js('window.__plug(false)')
  await until('Live disabled', async () => (await look()).disabled || null)
  await pick(2, 4)
  await settle('unplugged')
  assert.deepEqual(
    [(await sent()).slice(before), await sounding()],
    [[], [false, false, false, false]],
    'unplugged: a click of scene C sends nothing, no letter filled',
  )
  assert.equal(await badge(), null, 'unplugged: no LIVE badge')
  await js('window.__plug(true)')
  await until('Live enabled', async () => !(await look()).disabled || null)
  await settle('plugged back', { from: before })
  assert.deepEqual(
    [(await sent()).slice(before), await sounding()],
    [[[0xb0, MOD_W_CC, SCENE_W_CC[2]]], [false, false, true, false]],
    'plugged back: one CC1 parks W on C, and C sounds',
  )
  // another Out picked: Live parks that device too, and again the first one when it comes back
  const pickOut = (id) =>
    selectOption(
      js,
      `document.querySelector('nav.midi select.out')`,
      id,
      'MIDI Out',
    )
  // the firmware's RELEASE_W: CC116 on its commands channel, 16
  const RELEASE_W = [0xbf, 0x74, 0x00]
  const onFout = (await sent()).length
  const allFout = await js('window.__all.length')
  await pickOut('fother')
  await settle('another Out', { from: allFout, count: ALL })
  assert.deepEqual(
    [
      (await js('window.__all')).slice(allFout),
      await js('window.__other'),
      await sounding(),
    ],
    [
      [RELEASE_W],
      [[0xb0, MOD_W_CC, SCENE_W_CC[2]]],
      [false, false, true, false],
    ],
    'Out switched to another device: the first is released to its knob, the new one gets one CC1 for C, and C sounds',
  )
  await pickOut('fout')
  await settle('back on the first Out', { from: onFout })
  assert.deepEqual(
    [
      (await sent()).slice(onFout),
      (await js('window.__other')).slice(1),
      await sounding(),
    ],
    [
      [[0xb0, MOD_W_CC, SCENE_W_CC[2]]],
      [RELEASE_W],
      [false, false, true, false],
    ],
    'back on the first Out: the other is released and the first parked on C again',
  )
  // Live switched off while its device is unplugged: that device hears the release once it is back
  const allBack = await js('window.__all.length')
  await js('window.__plug(false)')
  await until('Live disabled', async () => (await look()).disabled || null)
  await pickOut('fother')
  await until(
    'Live on the other Out',
    async () => !(await look()).disabled || null,
  )
  await js(`${live}.click()`)
  await settle('Live off while unplugged')
  await js('window.__plug(true)')
  await settle('plugged back after Live off', { from: allBack, count: ALL })
  assert.deepEqual(
    (await js('window.__all')).slice(allBack),
    [RELEASE_W],
    'Live went off while its device was unplugged: back, it gets one RELEASE_W, or its W stays parked on C',
  )
  await pickOut('fout')
  await js(`${live}.click()`)
  await settle('Live on')
  // a drag plays its start from the first move: no scene that nobody picked
  await pick(3, 1)
  await settle('D2 followed')
  const beforeDrag = (await sent()).length
  const cellAt = (sid, cid) =>
    js(
      `(() => { const r = document.querySelectorAll('.instruments-matrix tbody tr')[${sid}].querySelectorAll('td.cell')[${cid}].getBoundingClientRect(); return [r.x + 20, r.y + r.height / 2] })()`,
    )
  const [from, to] = [await cellAt(2, 4), await cellAt(0, 3)]
  for (const [type, [x, y]] of [
    ['mouseMoved', from],
    ['mousePressed', from],
    ['mouseMoved', to],
  ])
    await cdp('Input.dispatchMouseEvent', {
      type,
      x,
      y,
      button: 'left',
      clickCount: type === 'mouseMoved' ? 0 : 1,
    })
  await settle('mid-drag', { from: beforeDrag })
  assert.deepEqual(
    [(await sent()).slice(beforeDrag), await sounding()],
    [[[0xb0, MOD_W_CC, SCENE_W_CC[2]]], [false, false, true, false]],
    'mid-drag C5 to A4 (D2 followed before): W goes to C, the drag start, never to A',
  )
  await cdp('Input.dispatchMouseEvent', {
    type: 'mouseReleased',
    x: to[0],
    y: to[1],
    button: 'left',
    clickCount: 1,
  })
  await settle('drag released')
  assert.equal(
    (await sent()).length,
    beforeDrag + 1,
    'releasing the drag sends nothing more',
  )
  // a drag across cells of the scene already sounding: one CC1, at its start
  await pick(1, 0)
  await settle('B1 followed')
  const beforeB = (await sent()).length
  const path = [
    await cellAt(1, 1),
    await cellAt(1, 2),
    await cellAt(1, 3),
    await cellAt(1, 5),
  ]
  await cdp('Input.dispatchMouseEvent', {
    type: 'mouseMoved',
    x: path[0][0],
    y: path[0][1],
    button: 'none',
  })
  await cdp('Input.dispatchMouseEvent', {
    type: 'mousePressed',
    x: path[0][0],
    y: path[0][1],
    button: 'left',
    clickCount: 1,
  })
  for (const [x, y] of path.slice(1)) {
    await cdp('Input.dispatchMouseEvent', {
      type: 'mouseMoved',
      x,
      y,
      button: 'left',
    })
    await settle('dragging over B')
  }
  await cdp('Input.dispatchMouseEvent', {
    type: 'mouseReleased',
    x: path[3][0],
    y: path[3][1],
    button: 'left',
    clickCount: 1,
  })
  await settle('drag over B released', { from: beforeB })
  assert.deepEqual(
    [
      (await sent()).slice(beforeB),
      await js(
        `document.querySelectorAll('.instruments-matrix tbody tr')[1].querySelectorAll('td.cell.active').length`,
      ),
    ],
    [[[0xb0, MOD_W_CC, SCENE_W_CC[1]]], 5],
    'drag B2 to B6 over four cells, B already sounding: exactly one CC1 for B, five cells selected',
  )
  // a reload keeps the cell last clicked: B1 and D3 selected, D3 clicked last, D plays after it
  await pick(1, 0)
  await pick(3, 2, 2)
  await settle('D3 clicked last')
  await reloaded(
    () => cdp('Page.reload'),
    'the editor after reload',
    `!!${live} && !${live}.disabled`,
  )
  await settle('after the reload', { from: 0 })
  assert.deepEqual(
    [await sent(), await sounding()],
    [[[0xb0, MOD_W_CC, SCENE_W_CC[3]]], [false, false, false, true]],
    'after the reload W stays on D, the scene of the cell clicked last',
  )
  // a selected cell clicked again opens the library: back to one cell of A through an unselected one
  await pick(0, 2)
  await settle('A3 picked')
  assert.equal(
    await js(`localStorage.getItem(${JSON.stringify(STORAGE_KEY.live)})`),
    '1',
  )
  await reloaded(
    () => cdp('Page.reload'),
    'the editor after reload',
    `!!${live} && !${live}.disabled`,
  )
  assert.equal((await look()).pressed, 'true', 'Live on survives a reload')
  await settle('after the reload with Live on', { from: 0 })
  assert.deepEqual(
    await sent(),
    [[0xb0, MOD_W_CC, SCENE_W_CC[0]]],
    'after the reload, W goes once to the scene still selected (A)',
  )
  // in the Instrument bar's save-as column: both bars end in their Library button
  const [fx, bx] = await js(
    `[${live}.getBoundingClientRect().left, document.querySelector('section.instrument nav.section-bar button[aria-label="save as…"]').getBoundingClientRect().left]`,
  )
  assert.ok(Math.abs(fx - bx) <= 1, `Live at x=${fx}, save as at x=${bx}`)
  const allOn = await js('window.__all.length')
  await click(live)
  await until(
    'Live off',
    async () => (await look()).pressed === 'false' || null,
  )
  await settle('Live off', { from: allOn, count: ALL })
  assert.deepEqual(
    [(await js('window.__all')).slice(allOn), await sounding()],
    [[RELEASE_W], [false, false, false, false]],
    'Live off: one RELEASE_W hands W back to the knob, and no ▶ anywhere',
  )
  // with Live off a letter plays nothing and says how to hear it; a double-click still selects
  await click(letterButton(1))
  await settle('letter B with Live off')
  assert.deepEqual(
    [
      (await js('window.__all')).slice(allOn + 1),
      await sounding(),
      await js(`${letterButton(1)}.title`),
    ],
    [[], [false, false, false, false], TITLE.scene('B', true, false)],
    'Live off: a click on letter B sends nothing, lights nothing, and its title says to switch Live on',
  )
  await pick(2, 1)
  await settle('a pick with Live off')
  assert.equal((await sent()).length, 1, 'Live switched off sends nothing')
  for (const name of ['System', 'Manual', 'Editor']) {
    await toTab(name)
    assert.equal(await badge(), null, `Live off: no LIVE badge on ${name}`)
  }
  // each switch-on says it again; × closes it, and switching off drops it
  await click(live)
  await until(
    'Live on again',
    async () => (await look()).pressed === 'true' || null,
  )
  assert.deepEqual(
    await notices(),
    [TITLE.liveOn],
    'Live on again: the notice again',
  )
  await click(`document.querySelector('.say-notice button')`)
  await until('the notice closed by ×', async () =>
    (await notices()).length === 0 ? true : null,
  )
  await click(live)
  await until(
    'Live off again',
    async () => (await look()).pressed === 'false' || null,
  )
  await click(live)
  await until(
    'Live on a third time',
    async () => (await look()).pressed === 'true' || null,
  )
  await click(live)
  await until(
    'Live off a third time',
    async () => (await look()).pressed === 'false' || null,
  )
  assert.deepEqual(await notices(), [], 'switching Live off drops its notice')
  await reloaded(
    () => cdp('Page.reload'),
    'the editor after reload',
    `!!${live} && !${live}.disabled`,
  )
  assert.equal((await look()).pressed, 'false', 'Live off survives a reload')
  await settle('a reload with Live off')
  assert.deepEqual(await sent(), [], 'Live off: a reload sends no CC1')
  await cdp('Page.removeScriptToEvaluateOnNewDocument', {
    identifier: fake.identifier,
  })
  ok(
    `Live: off by default and disabled without a MIDI Out; on, CC${MOD_W_CC} ${SCENE_W_CC.join('/')} once per pick, also within a scene, for the same cell, Escape and shift ranges, never for VERIFY or SAVE STATE; a drag once, at its start; switched on, a notice (Escape or × closes it) and a LIVE badge in view on every tab that leads to the button; a letter plays its scene, only with Live on; a new receive channel gets its setting, then W; unplugged sends nothing, plugged back one CC1; another Out is parked and the old one released; switched off, one RELEASE_W and no ▶; a drag plays its start; a reload keeps the cell last clicked; the choice survives a reload`,
  )
}

// one file of each format and a link onto bank positions, then the MIDI update as the module
// receives it: the decoded flash is the image withUserBank makes from the same instruments
{
  const fake = await cdp('Page.addScriptToEvaluateOnNewDocument', {
    source: `(() => {
      window.__syx = []
      const out = { id: 'bout', name: 'Bank Out', state: 'connected', connection: 'open', type: 'output', send(d) { if (d[0] === 0xf0) window.__syx.push(Array.from(d)) }, open: async () => out, close: async () => out, addEventListener() {}, removeEventListener() {} }
      const ma = { inputs: new Map(), outputs: new Map([['bout', out]]), sysexEnabled: true, onstatechange: null, addEventListener() {}, removeEventListener() {} }
      navigator.requestMIDIAccess = async () => ma
    })()`,
  })
  await open(null)
  await cdp('Page.navigate', { url: `${ORIGIN}/system` })
  await until('the bank panel', () =>
    js(`document.querySelectorAll('.bank-slot').length || null`),
  )
  await unfold()
  const SLOT = (i) => `document.querySelectorAll('.bank-slot')[${i}]`
  const POP = `document.querySelector('.bank-add')`
  const saved = () => js(`JSON.parse(localStorage.getItem(${SK.lastState}))`)
  const openAdd = async (i) => {
    await click(`${SLOT(i)}.querySelector('button.add')`)
    await until(`the popup on position ${i + 1}`, () =>
      js(`${POP}?.textContent.includes('position ${i + 1}') || null`),
    )
  }
  const rnd = rng(12)
  const files = [
    ['Bank In.tfi', writeTfi(randomFurnace(rnd))],
    ['Bank In.vgi', writeVgi(randomFurnace(rnd))],
    ['Bank In.dmp', writeDmpFile(randomFurnace(rnd))],
    ['Bank In Furnace.fui', writeFuiNew(randomFurnace(rnd, { extras: true }))],
    ['Bank In Old.fui', writeFuiOld(randomFurnace(rnd))],
  ]
  const placed = {}
  for (const [k, [name, bytes]] of files.entries()) {
    const path = join(work, name)
    writeFileSync(path, bytes)
    const want = readInstrumentFile(name, bytes)
    const pos = 3 + k * 7
    await openAdd(pos)
    const { root } = await cdp('DOM.getDocument')
    const { nodeId } = await cdp('DOM.querySelector', {
      nodeId: root.nodeId,
      selector: '.bank-add input[type=file]',
    })
    await cdp('DOM.setFileInputFiles', { nodeId, files: [path] })
    const id = await until(`${name} on position ${pos + 1}`, async () => {
      const st = await saved()
      const e = Object.values(st.library).find(
        (x) => JSON.stringify(x.instrument) === JSON.stringify(want.instrument),
      )
      return e && st.bank.overrides[pos] === e.id ? e.id : null
    })
    placed[pos] = want.instrument
    assert.equal((await saved()).library[id].name.startsWith('Bank In'), true)
  }
  const linked = { ...randomFurnace(rnd), name: 'x' }
  const viaLink = readInstrumentFile('l.tfi', writeTfi(linked)).instrument
  await openAdd(40)
  await js(
    `(() => { const i = ${POP}.querySelector('input[type=text]'); Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(i, ${JSON.stringify(instrumentLinkUrl(`${ORIGIN}/`, 'Bank Link ✓', viaLink))}); i.dispatchEvent(new Event('input', { bubbles: true })); ${POP}.querySelector('form').requestSubmit(); return true })()`,
  )
  await until('the link on position 41', async () => {
    const st = await saved()
    return st.bank.overrides[40] &&
      st.library[st.bank.overrides[40]].name === 'Bank Link ✓'
      ? true
      : null
  })
  placed[40] = viaLink

  // the MIDI update, as a user sends it
  await js(
    `(() => { const s = [...document.querySelectorAll('select')].find((x) => [...x.options].some((o) => o.value === 'bout')); Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, 'value').set.call(s, 'bout'); s.dispatchEvent(new Event('change', { bubbles: true })); return true })()`,
  )
  const fw = await js(
    `[...document.querySelectorAll('.flasher .grid .label')].find((l) => l.textContent === 'Firmware').nextElementSibling.querySelector('select').value`,
  )
  const flashBtn = `[...document.querySelectorAll('.flasher .actions button.primary')].find((b) => b.textContent === ${JSON.stringify(flashLabel('midi'))})`
  // unknown module: the default stable asks first only if a newer-layout beta is offered beside it
  await ackIfAsked('midi')
  await until('Flash firmware enabled', () =>
    js(`${flashBtn} && !${flashBtn}.disabled || null`),
  )
  await click(flashBtn)
  const sendBtn = `[...document.querySelectorAll('.flasher button.primary')].find((b) => /send/i.test(b.textContent))`
  await until('the blue-LED question', () => js(`!!${sendBtn} || null`))
  const entered = (await js('window.__syx')).length
  assert.equal(entered, 1, 'one entry message before the pages')
  await click(sendBtn)
  await until(
    'the pages sent',
    () =>
      js(
        `/Firmware sent over MIDI/.test(document.querySelector('.flasher .status')?.textContent ?? '') || null`,
      ),
    120000,
  )
  const frames = (await js('window.__syx')).slice(entered)

  const manifest = JSON.parse(
    readFileSync(
      new URL('../public/firmware/manifest.json', import.meta.url),
      'utf8',
    ),
  )
  const entry = manifest.firmwares.find((f) => f.id === fw)
  assert.ok(entry, `the flasher picked ${fw}, not in the manifest`)
  const base = imageFromHex(
    readFileSync(
      new URL(`../public/firmware/${entry.file}`, import.meta.url),
      'utf8',
    ),
  )
  const st = await saved()
  const lib = factoryLibrary(FACTORY_SOUNDS)
  const ids = defaultBankIds(lib)
  const want = withUserBank(base, st.bank, ids, st.library, INIT_INSTRUMENT_ID)
  const flash = syxToFlash(frames)
  assert.equal(
    Buffer.from(flash.slice(0, BOOT_START)).toString('hex'),
    Buffer.from(want.mem.slice(0, BOOT_START)).toString('hex'),
    'the module would hold another image than withUserBank makes',
  )
  const bank = readBank(flash)
  for (const [pos, inst] of Object.entries(placed))
    assert.deepEqual(
      [...bank[pos]],
      encodeChannel(inst, BANK_LR),
      `position ${Number(pos) + 1}`,
    )
  // Instrument bank › Save bank… / Load bank…: the file round trips, Flash firmware names the
  // loaded bank and flashes it; a broken file changes nothing; an old backup keeps the bank
  {
    const hex = (b) => Buffer.from(b).toString('hex')
    const downloads = join(work, 'bank-downloads')
    mkdirSync(downloads, { recursive: true })
    await cdp('Browser.setDownloadBehavior', {
      behavior: 'allow',
      downloadPath: downloads,
    })
    await cdp('Page.setInterceptFileChooserDialog', { enabled: true })
    const choose = async (what, action, files) => {
      const opened = new Promise((resolve) => {
        const on = (m) => {
          const d = JSON.parse(m.data)
          if (d.method !== 'Page.fileChooserOpened') return
          ws.removeEventListener('message', on)
          resolve(d.params)
        }
        ws.addEventListener('message', on)
      })
      await action()
      const { backendNodeId } = await until(
        `the file chooser for ${what}`,
        () => Promise.race([opened, sleep(100).then(() => null)]),
      )
      await cdp('DOM.setFileInputFiles', { backendNodeId, files })
    }
    const bankButton = (t) =>
      `[...document.querySelectorAll('.bank .actions button')].find((b) => b.textContent === ${JSON.stringify(t)})`
    const flashRow = () =>
      js(
        `[...document.querySelectorAll('.flasher .grid .label')].find((l) => l.textContent === 'Bank').nextElementSibling.textContent`,
      )
    const notice = () =>
      js(
        `(() => { const n = document.querySelector('.say-notice'); return n && [n.classList.contains('error'), n.querySelector('span').textContent] })()`,
      )
    const dismiss = () =>
      js(`document.querySelector('.say-notice button')?.click()`)
    await click(
      `[...document.querySelectorAll('.flasher button.primary')].find((b) => b.textContent === 'Yes')`,
    )

    const before = (await saved()).bank
    await js(
      `window.__asked = null; window.prompt = (_, d) => ((window.__asked = d), 'Live set')`,
    )
    await click(bankButton('Save bank…'))
    const path = await until('the bank file on disk', async () => {
      const done = readdirSync(downloads).filter(
        (n) => !n.endsWith('.crdownload'),
      )
      return done.length === 1 ? join(downloads, done[0]) : null
    })
    const now = new Date()
    const today = [now.getFullYear(), now.getMonth() + 1, now.getDate()]
      .map((n) => String(n).padStart(2, '0'))
      .join('-')
    const fileName = basename(path)
    assert.equal(fileName, `Live set ${today}.json`, 'bank name, local date')
    assert.equal(await js('window.__asked'), 'My bank', 'the name offered')
    const text = readFileSync(path, 'utf8')
    const read = readBankFile(text)
    assert.ok(read.ok, read.reason)
    assert.equal(read.file.name, 'Live set')
    assert.equal(read.file.positions.length, before.size)
    for (const [pos, inst] of Object.entries(placed))
      assert.deepEqual(
        encodeChannel(read.file.positions[pos].instrument, BANK_LR),
        encodeChannel(inst, BANK_LR),
        `the file's position ${Number(pos) + 1}`,
      )

    // back to factory, then Load bank… puts the file's bank back, reusing the library's sounds
    await click(bankButton('Restore factory bank'))
    await until(
      'the factory bank',
      async () => (await flashRow()) === 'factory bank' || null,
    )
    const libSize = Object.keys((await saved()).library).length
    await choose('Load bank…', () => click(bankButton('Load bank…')), [path])
    const loaded = await until('the loaded bank', async () => {
      const b = (await saved()).bank
      return b.file === fileName ? b : null
    })
    assert.deepEqual(loaded, {
      size: before.size,
      overrides: before.overrides,
      name: 'Live set',
      file: fileName,
    })
    assert.equal(
      Object.keys((await saved()).library).length,
      libSize,
      'every sound was already in the library',
    )
    assert.deepEqual(await notice(), [
      false,
      `Loaded bank Live set: ${before.size} positions`,
    ])
    const changed = Object.keys(before.overrides).filter(
      (s) => Number(s) < before.size,
    ).length
    const line = `your bank · ${fileName} · ${before.size} positions · ${changed} changed from factory`
    assert.equal(await flashRow(), line, 'Flash firmware names the file')
    assert.equal(
      await js(`document.querySelector('.bank .actions .info').textContent`),
      line,
    )
    if (process.env.BANK_SHOTS) {
      mkdirSync(process.env.BANK_SHOTS, { recursive: true })
      await cdp('Emulation.setDeviceMetricsOverride', {
        width: 1400,
        height: 900,
        deviceScaleFactor: 1,
        mobile: false,
      })
      await dismiss()
      for (const [name, sel] of [
        ['bank-section', `document.querySelector('details.bank')`],
        ['flash-bank-row', `document.querySelector('details.firmware .grid')`],
      ]) {
        const r = await js(
          `(() => { const e = ${sel}; e.scrollIntoView({ block: 'start' }); const t = e.getBoundingClientRect(); return { x: t.x + scrollX, y: t.y + scrollY, width: t.width, height: Math.min(t.height, 1600) } })()`,
        )
        const shot = await cdp('Page.captureScreenshot', {
          format: 'png',
          clip: { ...r, scale: 1 },
          captureBeyondViewport: true,
        })
        writeFileSync(
          join(process.env.BANK_SHOTS, `${name}-1400.png`),
          Buffer.from(shot.data, 'base64'),
        )
      }
      await cdp('Emulation.clearDeviceMetricsOverride')
    }

    // the MIDI update now carries the file's positions
    await js('window.__syx = []')
    await until('Flash firmware enabled', () =>
      js(`${flashBtn} && !${flashBtn}.disabled || null`),
    )
    await click(flashBtn)
    await until('the blue-LED question', () => js(`!!${sendBtn} || null`))
    await click(sendBtn)
    await until(
      'the pages sent',
      () =>
        js(
          `/Firmware sent over MIDI/.test(document.querySelector('.flasher .status')?.textContent ?? '') || null`,
        ),
      120000,
    )
    const flash2 = syxToFlash((await js('window.__syx')).slice(1))
    const st2 = await saved()
    assert.equal(
      hex(flash2.slice(0, BOOT_START)),
      hex(
        withUserBank(
          base,
          st2.bank,
          ids,
          st2.library,
          INIT_INSTRUMENT_ID,
        ).mem.slice(0, BOOT_START),
      ),
    )
    assert.deepEqual(
      readBank(flash2).map(hex),
      read.file.positions.map((p) => hex(encodeChannel(p.instrument, BANK_LR))),
      'the module would hold the loaded file, position by position',
    )
    await click(
      `[...document.querySelectorAll('.flasher button.primary')].find((b) => b.textContent === 'Yes')`,
    )

    // broken files: refused with the reason, the bank stays
    const broken = JSON.parse(text)
    broken.positions[0].operators[0].ar = 99
    for (const [name, body, reason] of [
      ['cut bank.json', text.slice(0, 200), 'Not a valid JSON file.'],
      [
        'bad bank.json',
        JSON.stringify(broken),
        'Position 1: operator 1: ar must be an integer 0-31, got 99.',
      ],
    ]) {
      await dismiss()
      const p = join(work, name)
      writeFileSync(p, body)
      await choose(name, () => click(bankButton('Load bank…')), [p])
      assert.deepEqual(
        await until(`the ${name} refusal`, async () => {
          const n = await notice()
          return n?.[0] ? n : null
        }),
        [true, `${name}: ${reason} Your bank is unchanged.`],
      )
      assert.deepEqual((await saved()).bank, loaded, `${name}: bank kept`)
    }

    // an edit: the file no longer describes the bank; loading over it asks first
    await js(
      `(() => { const s = document.querySelectorAll('.bank-slot')[0].querySelector('select'); Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, 'value').set.call(s, ${JSON.stringify(ids[5])}); s.dispatchEvent(new Event('change', { bubbles: true })) })()`,
    )
    const edited = await until('the edit saved', async () => {
      const b = (await saved()).bank
      return b.file === '' ? b : null
    })
    assert.equal(edited.name, 'Live set', 'the name stays')
    assert.doesNotMatch(await flashRow(), /\.json/)
    await js(
      `window.__asked = []; window.confirm = (m) => (window.__asked.push(m), false)`,
    )
    await choose('Load bank… declined', () => click(bankButton('Load bank…')), [
      path,
    ])
    await until('the question', () => js('window.__asked.length || null'))
    assert.deepEqual(await js('window.__asked'), [
      `Replace your instrument bank with "Live set" (${fileName})?`,
    ])
    assert.deepEqual((await saved()).bank, edited, 'declined: nothing changes')

    // Editor backup › Restore… of a backup from before the bank: the bank in use stays
    await js(
      `window.confirm = (m) => (sessionStorage.setItem('asked', m), true)`,
    )
    const oldBackup = join(work, 'backup-v15.json')
    writeFileSync(oldBackup, fixtureV15)
    await reloaded(
      () =>
        choose(
          'the old backup',
          () =>
            click(
              `[...document.querySelectorAll('.editor-data button')].find((b) => b.textContent === 'Restore…')`,
            ),
          [oldBackup],
        ),
      'the editor after the restore',
      `document.readyState === 'complete' && document.querySelectorAll('.bank-slot').length > 0`,
    )
    const after = await saved()
    assert.equal(after.version, CURRENT)
    assert.match(
      await js(`sessionStorage.getItem('asked')`),
      /\n\nThis backup is from before the instrument bank: your current bank is kept\./,
      'the restore question says the bank stays',
    )
    assert.deepEqual(after.bank, edited, 'the bank in use is kept')
    for (const id of Object.values(edited.overrides))
      assert.ok(after.library[id], `the bank's instrument ${id} is kept`)
    assert.deepEqual(
      Object.keys(after.patches).sort(),
      Object.keys(JSON.parse(fixtureV15).patches).sort(),
      "the backup's patches",
    )
    ok(
      `bank file: Save bank… writes "${fileName}" (local date) with the ${before.size} positions; Load bank… brings back the same bank reusing the library, Flash firmware shows "${line}" and the MIDI update carries it; 2 broken files refused with the reason, the bank kept; an edit drops the file name and a load over it asks; an old backup keeps the bank`,
    )
  }
  await cdp('Page.removeScriptToEvaluateOnNewDocument', {
    identifier: fake.identifier,
  })
  ok(
    `bank: .tfi, .vgi, .dmp, 2 .fui and a link onto 6 positions; the MIDI update (${frames.length} frames, ${fw}) decodes to withUserBank's image, each position its instrument`,
  )
}

// factory instruments with edits in links: opening or «Not now» writes nothing; adding or
// pasting never touches an existing entry. One sound has other bits than the local factory copy
{
  const lastState = () => js(`localStorage.getItem(${SK.lastState})`)
  const canon = (o) =>
    JSON.stringify(o, (_, v) =>
      v && typeof v === 'object' && !Array.isArray(v)
        ? Object.fromEntries(Object.entries(v).sort())
        : v,
    )
  // a fresh profile saves nothing until a change; a link opened there must not either
  const mineSound = {
    ...FACTORY_SOUNDS[5],
    al: 1,
    fb: 6,
  }
  delete mineSound.name
  await open(null)
  await cdp('Page.navigate', {
    url: instrumentLinkUrl(`${ORIGIN}/`, 'Mine', mineSound),
  })
  const instCard = `document.querySelector('[aria-label^="Shared instrument"]')?.closest('.modal')`
  await until('the instrument card', () => js(`!!${instCard} || null`))
  await sleep(400)
  assert.equal(
    await lastState(),
    null,
    'opening a link on a fresh profile saved a state',
  )
  // a user entry of its own, so the state is saved in the app's shape and has one to protect
  await click(
    `[...${instCard}.querySelectorAll('footer button')].find((b) => b.textContent.startsWith('Add'))`,
  )
  await until('the saved state', () => lastState())
  await sleep(400)
  const s0 = await lastState()
  const lib0 = JSON.parse(s0).library
  assert.equal(
    JSON.parse(s0).browserOn,
    true,
    'Add left the library open: each card below must open over it',
  )
  const sys = Object.values(lib0).filter((e) => e.system)
  assert.ok(sys.length > 40, `${sys.length} factory entries`)
  const [piano, bass, organ] = [sys[1], sys[2], sys[3]]
  const edited = { ...piano.instrument, fb: (piano.instrument.fb + 1) % 8 }
  // the same name with other bits, as a bank from another release would carry it
  const older = { ...organ.instrument, al: (organ.instrument.al + 2) % 8 }
  const linkLib = {
    ...lib0,
    'old-organ': {
      id: 'old-organ',
      name: organ.name,
      system: true,
      instrument: older,
    },
  }
  const cells = [
    { ...edited, origin: piano.id },
    { ...bass.instrument, origin: bass.id },
    { ...older, origin: 'old-organ' },
    { ...organ.instrument, origin: organ.id },
  ]
  const patch = {
    id: 'x',
    name: 'Linked factory',
    routing: [3, 3, 3, 3, 3, 3],
    scenes: [0, 1, 2, 3].map((sid) => ({
      lfo: 0,
      channels: [0, 1, 2, 3, 4, 5].map((cid) =>
        structuredClone(cells[(sid + cid) % cells.length]),
      ),
    })),
  }
  const links = {
    patch: patchLinkUrl(`${ORIGIN}/`, patch, linkLib),
    instrument: instrumentLinkUrl(`${ORIGIN}/`, piano.name, edited),
    scene: sceneLinkUrl(`${ORIGIN}/`, patch, 1, linkLib),
  }
  const card = (kind) =>
    `document.querySelector('[aria-label^="Shared ${kind}"]')?.closest('.modal')`
  const button = (kind, text) =>
    `[...${card(kind)}.querySelectorAll('footer button')].find((b) => b.textContent.startsWith(${JSON.stringify(text)}))`
  const visit = async (kind) => {
    await cdp('Page.navigate', { url: links[kind] })
    await until(`the ${kind} card`, () => js(`!!${card(kind)} || null`))
  }
  const settle = () => sleep(400)

  // (a) open, look, «Not now»: storage byte for byte as before
  for (const kind of ['patch', 'scene', 'instrument']) {
    await visit(kind)
    await settle()
    assert.equal(
      await lastState(),
      s0,
      `opening a ${kind} link changed the saved state`,
    )
    await click(button(kind, 'Not now'))
    await until(`the ${kind} card to close`, () =>
      js(`${card(kind)} ? null : true`),
    )
    await settle()
    assert.equal(
      await lastState(),
      s0,
      `«Not now» on a ${kind} link changed the saved state`,
    )
  }

  // (b) «Add patch»: every existing entry byte for byte; the edit only in the new patch's cells
  await visit('patch')
  await click(button('patch', 'Add patch'))
  await until('the patch added', async () => {
    const st = JSON.parse(await lastState())
    return Object.values(st.patches).some((p) => p.name === patch.name) || null
  })
  await settle()
  const s1 = JSON.parse(await lastState())
  for (const [id, e] of Object.entries(lib0))
    assert.equal(
      JSON.stringify(s1.library[id]),
      JSON.stringify(e),
      `library entry ${e.name} changed`,
    )
  const fresh = Object.values(s1.library).filter((e) => !(e.id in lib0))
  assert.deepEqual(
    fresh.map((e) => [e.name, e.system, canon(e.instrument) === canon(older)]),
    [[`${organ.name} (2)`, false, true]],
    'only the sound whose bits differ from the factory copy is new, under a numbered name',
  )
  const before = JSON.parse(s0)
  for (const [id, p] of Object.entries(before.patches))
    assert.equal(
      JSON.stringify(s1.patches[id]),
      JSON.stringify(p),
      `patch ${p.name} changed`,
    )
  const added = Object.values(s1.patches).find((p) => p.name === patch.name)
  const originOf = {
    [piano.id]: piano.id,
    [bass.id]: bass.id,
    [organ.id]: organ.id,
    'old-organ': fresh[0].id,
  }
  added.scenes.forEach((s, sid) => {
    s.channels.forEach((c, cid) => {
      const { origin, ...want } = patch.scenes[sid].channels[cid]
      const { origin: got, ...sound } = c
      assert.deepEqual(
        sound,
        want,
        `${'ABCD'[sid]}${cid + 1}: the cell's sound`,
      )
      assert.equal(
        got,
        originOf[origin],
        `${'ABCD'[sid]}${cid + 1}: its origin`,
      )
    })
  })

  // the instrument link: «Add» makes a new entry for the edited sound; the factory one stays
  await visit('instrument')
  await click(button('instrument', 'Add'))
  await until(
    'the instrument added',
    async () =>
      Object.keys(JSON.parse(await lastState()).library).length >
        Object.keys(s1.library).length || null,
  )
  const s2 = JSON.parse(await lastState())
  for (const [id, e] of Object.entries(s1.library))
    assert.equal(
      JSON.stringify(s2.library[id]),
      JSON.stringify(e),
      `library entry ${e.name} changed`,
    )
  const mineNew = Object.values(s2.library).filter((e) => !(e.id in s1.library))
  assert.deepEqual(
    mineNew.map((e) => [e.name, e.system]),
    [[`${piano.name} (2)`, false]],
  )
  // «Paste into scene» C of the new patch: entries and every other scene and patch byte for byte
  await visit('scene')
  await js(`window.confirm = () => true`)
  await click(
    `${card('scene')}.querySelector('[aria-label="Paste into scene C"]')`,
  )
  await until('the scene pasted', () => js(`${card('scene')} ? null : true`))
  await sleep(400)
  const s3 = JSON.parse(await lastState())
  for (const [id, e] of Object.entries(s2.library))
    assert.equal(
      JSON.stringify(s3.library[id]),
      JSON.stringify(e),
      `scene paste: library entry ${e.name} changed`,
    )
  assert.deepEqual(
    Object.keys(s3.library).filter((id) => !(id in s2.library)),
    [],
    'scene paste: every sound reused, the older organ included',
  )
  for (const [id, p] of Object.entries(s2.patches))
    if (id !== added.id)
      assert.equal(
        JSON.stringify(s3.patches[id]),
        JSON.stringify(p),
        `scene paste: patch ${p.name} changed`,
      )
  const into = s3.patches[added.id]
  for (const sid of [0, 1, 3])
    assert.equal(
      JSON.stringify(into.scenes[sid]),
      JSON.stringify(s2.patches[added.id].scenes[sid]),
      `scene paste: scene ${'ABCD'[sid]} changed`,
    )
  into.scenes[2].channels.forEach((c, cid) => {
    const { origin, ...want } = patch.scenes[1].channels[cid]
    const { origin: got, ...sound } = c
    assert.deepEqual(sound, want, `C${cid + 1}: the pasted sound`)
    assert.equal(got, originOf[origin], `C${cid + 1}: its origin`)
  })
  ok(
    `factory links: opening and «Not now» (patch, scene, instrument) leave the saved state byte for byte; «Paste into scene» C changes only that scene, reuses every sound; «Add patch» keeps all ${Object.keys(lib0).length} entries and every patch byte for byte, edits only in the new patch, factory sounds reused, the one with other bits added as "${organ.name} (2)"; an edited factory instrument link adds "${piano.name} (2)"`,
  )
}

// UI invariants on every view, card, popup and notice the editor opens, at 1400 and 390 px:
// button rows, clipped text, the font scale, contrast, overlaps, dialogs' way out, action rows
{
  const lib = Object.fromEntries(
    FACTORY_SOUNDS.map(({ name, ...instrument }, i) => [
      `f${i}`,
      { id: `f${i}`, name, system: true, instrument },
    ]),
  )
  const auditPatch = {
    name: 'Audit',
    routing: [3, 3, 3, 3, 3, 3],
    scenes: [0, 1, 2, 3].map((sid) => ({
      lfo: sid,
      channels: [0, 1, 2, 3, 4, 5].map((cid) => ({
        ...lib[`f${sid * 6 + cid}`].instrument,
        origin: `f${sid * 6 + cid}`,
      })),
    })),
  }
  const link = (q) => `${ORIGIN}/?${q}`
  const fresh = async (path = '/') => {
    await cdp('Page.navigate', { url: `${ORIGIN}${path}` })
    await until('the editor', () =>
      js(`!!document.querySelector('.app-header') || null`),
    )
    await js('localStorage.clear()')
    await reloaded(
      () => cdp('Page.reload'),
      'the editor on a fresh profile',
      `!!document.querySelector('.app-header')`,
    )
  }
  const card = async (q, sel) => {
    await open(null)
    await cdp('Page.navigate', { url: link(q) })
    await until(sel, () => js(`!!document.querySelector('${sel}') || null`))
  }
  const unfoldAll = async () => {
    // shown ones: the Monitor stays mounted hidden, its sections there before a lazy view loads
    await until('the sections of the view shown', () =>
      js(
        `[...document.querySelectorAll('main details, #app details')].some((d) => d.checkVisibility()) || null`,
      ),
    )
    // a section can render closed sections of its own once open: click until none is left
    await until('every section open', () =>
      js(
        `(() => { const shut = document.querySelectorAll('details:not([open])'); shut.forEach((d) => { d.open = true }); return shut.length === 0 || null })()`,
      ),
    )
  }

  // name, how to reach it, and for a dialog the selector Escape must remove
  const STATES = [
    ['Editor', () => fresh()],
    [
      'library browser',
      async () => {
        await fresh()
        await js(
          `document.querySelector('button[title="${TITLE.browse}"]').click()`,
        )
        await until('the browser', () =>
          js(`!!document.querySelector('#browser') || null`),
        )
      },
      '#browser',
    ],
    [
      'Copy from Patch',
      async () => {
        await fresh()
        await js(
          `document.querySelector('button[title="${TITLE.browse}"]').click()`,
        )
        await until('the browser', () => js(`!!${browserTab('patch')} || null`))
        await js(`${browserTab('patch')}.click()`)
        await until('Copy from Patch', () =>
          js(
            `!!document.querySelector('[aria-label="Copy from Patch"]') || null`,
          ),
        )
      },
      '[aria-label="Copy from Patch"]',
    ],
    [
      'Kits',
      async () => {
        await fresh()
        await js(
          `document.querySelector('button[title="${TITLE.browse}"]').click()`,
        )
        await until('the browser', () => js(`!!${browserTab('kits')} || null`))
        await js(`${browserTab('kits')}.click()`)
        await until('Kits', () =>
          js(`!!document.querySelector('[data-ui="kits"]') || null`),
        )
      },
      '[aria-label="Kits"]',
    ],
    ...['patches', 'kits'].map((tab) => [
      `Patch Library ${tab}`,
      async () => {
        await fresh()
        await js(
          `document.querySelector('button[title="${TITLE.patchLibrary}"]').click()`,
        )
        await until('the Patch Library', () =>
          js(`!!document.querySelector('#patch-library') || null`),
        )
        await js(
          `document.querySelector('#patch-library .browser-tabs a[data-tab="${tab}"]').click()`,
        )
        await until(tab, () =>
          js(
            `!!document.querySelector('#patch-library [data-ui="patch-${tab === 'patches' ? 'list' : 'kits'}"]') || null`,
          ),
        )
      },
      '#patch-library',
    ]),
    [
      'System, every section open',
      async () => {
        await fresh('/#admin')
        await toView('System')
        await unfoldAll()
      },
    ],
    [
      'bank «+»',
      async () => {
        await fresh('/#admin')
        await toView('System')
        await unfoldAll()
        await until('a bank position «+»', () =>
          js(
            `((b) => (b ? (b.click(), true) : null))(document.querySelectorAll('.bank-slot button.add')[2])`,
          ),
        )
        await until('the bank popup', () =>
          js(`!!document.querySelector('.bank-add') || null`),
        )
      },
      '.bank-add',
    ],
    [
      'Monitor, every section open',
      async () => {
        await fresh('/#admin')
        await toView('Monitor')
        await unfoldAll()
      },
    ],
    [
      'Manual',
      async () => {
        await fresh()
        await toView('Manual')
        // sections parse before the labs' modules run and fill their buttons: wait for load
        await until('the tutorial, its labs running', () =>
          js(tutorialLoaded()),
        )
      },
    ],
    [
      'instrument card',
      () =>
        card(
          `i=${encodeInstrumentLink(lib.f5.name, lib.f5.instrument)}`,
          '.instrument-card',
        ),
      '.instrument-card',
    ],
    [
      'patch card',
      () => card(`p=${encodePatchLink(auditPatch, lib)}`, '.patch-card'),
      '.patch-card',
    ],
    [
      'scene card',
      () => card(`s=${encodeSceneLink(auditPatch, 1, lib)}`, '.scene-card'),
      '.scene-card',
    ],
    [
      'Undo notice',
      async () => {
        await card(`s=${encodeSceneLink(auditPatch, 1, lib)}`, '.scene-card')
        await js(
          `document.querySelector('.scene-card button[aria-label="Paste into scene C"]').click()`,
        )
        await until('the Undo notice', () =>
          js(`!!document.querySelector('.say-notice .card-action') || null`),
        )
      },
    ],
    [
      'error notice',
      async () => {
        await open(null)
        await cdp('Page.navigate', { url: link('p=1.AAAA') })
        await until('the error notice', () =>
          js(`!!document.querySelector('.say-notice.error') || null`),
        )
      },
    ],
  ]
  const opts = JSON.stringify({
    allow: ALLOW,
    fontScale: FONT_SCALE,
    controlH: CONTROL_H,
    overlays: OVERLAYS,
  })
  const pressEscape = async () => {
    for (const type of ['keyDown', 'keyUp'])
      await cdp('Input.dispatchKeyEvent', {
        type,
        key: 'Escape',
        code: 'Escape',
        windowsVirtualKeyCode: 27,
      })
  }
  const inPage = (frame, fn) => js(`${frame}eval(${JSON.stringify(fn)})`)
  const totals = {
    states: 0,
    buttons: 0,
    rows: 0,
    texts: 0,
    controls: 0,
    dialogs: 0,
    actionRows: 0,
  }
  const allowedSeen = new Map()
  const bad = []
  for (const width of [1400, 390]) {
    for (const [name, reach, dialog] of STATES) {
      const size = (height) =>
        cdp('Emulation.setDeviceMetricsOverride', {
          width,
          height,
          deviceScaleFactor: 1,
          mobile: width < 500,
        })
      await size(900)
      await reach()
      await sleep(300)
      const tutorial = name === 'Manual'
      if (tutorial)
        await js(
          `(() => { const f = document.querySelector('iframe'); f.style.height = f.contentDocument.documentElement.scrollHeight + 'px' })()`,
        )
      // every point on screen, so contrast reads what is really painted under each text
      let height = Math.min(
        await js('document.documentElement.scrollHeight'),
        16000,
      )
      await size(height)
      // a list sized in vh shows its last rows only once the viewport is tall enough for them
      for (let i = 0; i < 4 && !tutorial; i++) {
        const hidden = await js(
          `Math.max(0, ...[...document.querySelectorAll('#app *, .modal *')].filter((e) => /auto|scroll/.test(getComputedStyle(e).overflowY)).map((e) => e.scrollHeight - e.clientHeight))`,
        )
        if (!hidden || height >= 16000) break
        height = Math.min(height + 2 * hidden, 16000)
        await size(height)
      }
      await js(
        'new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)))',
      )
      const frame = tutorial
        ? "document.querySelector('iframe').contentWindow."
        : ''
      const r = await inPage(frame, `(${auditPage})(${opts})`)
      const re = await inPage(frame, `(${recountPage})()`)
      const where = `${name} at ${width} px`
      assert.deepEqual(
        {
          buttons: r.counts.buttons + r.counts.buttonsCovered,
          texts: r.counts.texts + r.counts.textsCovered,
          dialogs: r.counts.dialogs,
          actionRows: r.counts.actionRows + r.counts.actionRowsCovered,
        },
        re,
        `${where}: the audit read other elements than a plain recount`,
      )
      assert.equal(
        r.counts.buttons,
        r.counts.buttonsInRows,
        `${where}: a button fell out of the rows`,
      )
      assert.ok(r.counts.texts > 0, `${where}: no text examined`)
      assert.equal(
        r.counts.pageOverflow <= 0,
        true,
        `${where}: the page scrolls sideways by ${r.counts.pageOverflow} px`,
      )
      assert.equal(
        r.counts.unhit,
        0,
        `${where}: ${r.counts.unhit} texts off screen, contrast unmeasured`,
      )
      if (dialog)
        assert.ok(r.counts.dialogs >= 1, `${where}: the dialog is not open`)
      for (const f of r.findings)
        bad.push(`${where}: check ${f.check} ${f.el}: ${f.what}`)
      for (const a of r.allowedHits)
        allowedSeen.set(`check ${a.check} ${a.el.replace(/ «.*»/, '')}`, a.why)
      totals.states++
      for (const k of [
        'buttons',
        'rows',
        'texts',
        'controls',
        'dialogs',
        'actionRows',
      ])
        totals[k] += r.counts[k]
      if (dialog) {
        await size(900)
        await pressEscape()
        await until(`${where}: Escape closes it`, () =>
          js(`!document.querySelector('${dialog}') || null`),
        )
      }
    }
  }
  await cdp('Emulation.clearDeviceMetricsOverride')
  console.log(
    `browser: UI audit allowlisted, with reasons:\n${[...allowedSeen].map(([k, why]) => `  ${k} — ${why}`).join('\n')}`,
  )
  assert.deepEqual(
    bad,
    [],
    `UI invariants broken:\n${bad.join('\n')}${errors.length ? `\npage errors so far, likely the cause:\n${errors.join('\n')}` : ''}`,
  )
  assert.equal(totals.states, 2 * STATES.length)
  ok(
    `UI invariants on ${STATES.length} views, cards, popups and notices at 1400 and 390 px: ${totals.buttons} buttons in ${totals.rows} rows, ${totals.texts} texts (clipping, ${FONT_SCALE.length}-size scale, WCAG contrast), ${totals.controls} controls without overlap, ${totals.dialogs} dialogs closing on Escape, ${totals.actionRows} action rows aligned; ${allowedSeen.size} allowlisted`,
  )
}

// A second page of the same origin, on its own DevTools socket; a dialog there fails the run too
const openPage = async () => {
  const t = await fetch(`http://127.0.0.1:${devPort}/json/new?about:blank`, {
    method: 'PUT',
  }).then((r) => r.json())
  const sock = new WebSocket(t.webSocketDebuggerUrl)
  await new Promise((r, j) => {
    sock.onopen = r
    sock.onerror = j
  })
  let id = 1
  const waiting = new Map()
  sock.onmessage = (m) => {
    const msg = JSON.parse(m.data)
    if (msg.id && waiting.has(msg.id)) {
      const { resolve, reject } = waiting.get(msg.id)
      waiting.delete(msg.id)
      msg.error ? reject(new Error(msg.error.message)) : resolve(msg.result)
    } else if (msg.method === 'Page.javascriptDialogOpening') {
      console.error(
        `test-browser: page ${t.id} opened a ${msg.params.type} dialog: ${msg.params.message}`,
      )
      process.exit(1)
    } else if (msg.method === 'Runtime.exceptionThrown')
      errors.push(
        msg.params.exceptionDetails.exception?.description ??
          msg.params.exceptionDetails.text,
      )
  }
  const send = (method, params = {}) =>
    new Promise((resolve, reject) => {
      const n = id++
      waiting.set(n, { resolve, reject })
      sock.send(JSON.stringify({ id: n, method, params }))
    })
  const run = async (expression) => {
    const r = await send('Runtime.evaluate', {
      expression,
      awaitPromise: true,
      returnByValue: true,
    })
    if (r.exceptionDetails)
      throw new Error(
        `page ${t.id} threw: ${r.exceptionDetails.exception?.description ?? r.exceptionDetails.text}`,
      )
    return r.result.value
  }
  await send('Page.enable')
  await send('Runtime.enable')
  return {
    cdp: send,
    js: run,
    // resolves once the page is gone and, if it owned the editor, the lock is seen free
    close: async () => {
      const held = await run(
        `document.querySelector('.midi-panel') && !document.querySelector('.tab-notice') ? navigator.locks.query().then((q) => q.held.map((l) => l.clientId)) : []`,
      )
      sock.close()
      await fetch(`http://127.0.0.1:${devPort}/json/close/${t.id}`)
      await until(`page ${t.id} closed`, () =>
        fetch(`http://127.0.0.1:${devPort}/json/list`)
          .then((r) => r.json())
          .then((l) => !l.some((x) => x.id === t.id) || null),
      )
      if (held.length)
        await until(`page ${t.id}'s editor lock released`, () =>
          js(
            `navigator.locks.query().then((q) => !q.held.some((l) => ${JSON.stringify(held)}.includes(l.clientId)) || null)`,
          ),
        )
    },
  }
}

// Two tabs, one editor: only the tab holding the lock saves the state and talks to the module
{
  const FAKE_OUT = `(() => {
    window.__sent = []
    const out = { id: 'tout', name: 'Tab Out', state: 'connected', connection: 'open', type: 'output', send(d) { window.__sent.push(Array.from(d)) }, open: async () => out, close: async () => out, addEventListener() {}, removeEventListener() {} }
    const ma = { inputs: new Map(), outputs: new Map([['tout', out]]), sysexEnabled: true, onstatechange: null, addEventListener() {}, removeEventListener() {} }
    navigator.requestMIDIAccess = async () => ma
  })()`
  const EDITOR = `!!document.querySelector('button[title="${TITLE.browse}"]')`
  const SLIDER = `document.querySelectorAll('.channel .operator')[3].querySelectorAll('input[type=range]')[2]`
  // each tab is a { js, cdp } pair; tab 1 is the suite's own page
  const tab1 = { js, cdp }
  // read-only marks the editor's own frame inert; an open library popup inerts the panels beside it
  const view = (t) =>
    t.js(
      `({ banner: document.querySelector('.tab-notice')?.textContent ?? null, inert: !!document.querySelector('.midi-panel').parentElement.closest('[inert]'), value: ${SLIDER}.value })`,
    )
  // synthetic input reaches a slider under inert: a read-only tab must refuse it below the UI
  const setValue = (t, v) =>
    t.js(
      `(() => { const r = ${SLIDER}; Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(r, '${v}'); r.dispatchEvent(new Event('input', { bubbles: true })) })()`,
    )
  const saved = () => js(`localStorage.getItem(${SK.lastState})`)
  // past MidiIO's throttle and valtio's batch: what would be saved or sent has been
  const settle = () => sleep(500)
  const takeOverIn = (t) =>
    t.js(
      `[...document.querySelectorAll('.tab-notice button, .card-actions button')].find((b) => b.textContent === ${JSON.stringify(USE_THIS_TAB)}).click()`,
    )
  // a timeout says who holds the lock and what each tab shows
  const role = (t, what, owns) =>
    until(what, async () => {
      const v = await view(t)
      const shown = owns
        ? v.banner === null && !v.inert
        : v.banner !== null && v.inert
      return shown ? v : null
    }).catch(async (e) => {
      const state = async (u) =>
        u
          .js(
            `navigator.locks.query().then((q) => ({ visibility: document.visibilityState, held: q.held.map((l) => l.clientId), pending: q.pending.length }))`,
          )
          .then(async (s) => JSON.stringify({ ...s, ...(await view(u)) }))
          .catch((x) => x.message)
      throw new Error(
        `${e.message}; this tab ${await state(t)}; tab 1 ${await state(tab1)}`,
      )
    })
  const owner = (t, what) => role(t, what, true)
  const readOnly = (t, what) => role(t, what, false)
  // what a close or reload dispatches; busy is the MIDI Out light, lit while the queue drains
  const leaving = (t) =>
    t.js(
      `(() => { const e = new Event('beforeunload', { cancelable: true }); dispatchEvent(e); return { asks: e.defaultPrevented, busy: !!document.querySelector('.midi-panel i.active') } })()`,
    )
  const drained = (t, what, sends = false, from = 0) =>
    drainWire(t.js, 'window.__sent.length', { what, sends, from })
  const load = async (t, url = `${ORIGIN}/`) => {
    await t.cdp('Page.navigate', { url })
    await until('the editor', () => t.js(EDITOR)).catch(async (e) => {
      const at = await t
        .js(
          `JSON.stringify({ href: location.href, ready: document.readyState, app: document.getElementById('app')?.childElementCount ?? null, controller: !!navigator.serviceWorker?.controller })`,
        )
        .catch((x) => x.message)
      throw new Error(`${e.message} in a new tab; it shows ${at}`)
    })
  }

  const fake = await cdp('Page.addScriptToEvaluateOnNewDocument', {
    source: FAKE_OUT,
  })
  await open(null)
  await js(
    `localStorage.setItem(${JSON.stringify(STORAGE_KEY.midiOutId)}, 'tout')`,
  )
  await reloaded(() => cdp('Page.reload'), 'the editor after reload', EDITOR)
  await owner(tab1, 'tab 1 to own the editor')

  const tab2 = await openPage()
  await tab2.cdp('Page.addScriptToEvaluateOnNewDocument', { source: FAKE_OUT })
  await load(tab2)
  const ro = await readOnly(tab2, 'tab 2 read-only')
  assert.match(
    ro.banner,
    new RegExp(`^The editor is open in another tab\\..*${USE_THIS_TAB}$`),
    'tab 2 says why and offers the take-over',
  )

  // the MIDI Out light shows queue activity: it must not flash for messages that never leave
  const WATCH_LED = `window.__ledLit = false; new MutationObserver(() => { if (document.querySelector('.midi-panel i.active')) window.__ledLit = true }).observe(document.querySelector('.midi-panel'), { subtree: true, attributes: true, childList: true })`
  await js(WATCH_LED)
  const sent1 = await js('window.__sent.length')
  await setValue(tab1, 60)
  await drained(tab1, 'an edit in the owning tab', true, sent1)
  const after1 = await saved()
  await until('the edit in the owning tab to reach the fake MIDI Out', () =>
    js('window.__sent.length > 0 || null'),
  )
  assert.equal(
    await js('window.__ledLit'),
    true,
    'fixture: the MIDI Out light flashes for what the owner sends',
  )
  await setValue(tab2, 20)
  await drained(tab2, 'an edit in the read-only tab')
  assert.equal(
    await saved(),
    after1,
    'an edit in the read-only tab saves nothing',
  )
  assert.deepEqual(
    await tab2.js('window.__sent'),
    [],
    'the read-only tab sends the module nothing',
  )
  // every other way out, clicked past the inert view: VERIFY (CRC after the queue), Live on and
  // off (W, then the release), and the Monitor's test note (a raw message)
  await tab2.js(WATCH_LED)
  await tab2.js(
    `document.querySelector('a[title="Verify State Checksum"]').click()`,
  )
  const LIVE = `document.querySelector('nav.section-bar button[aria-label="live"]')`
  await tab2.js(`${LIVE}.click()`)
  await sleep(200)
  await tab2.js(`${LIVE}.click()`)
  await tab2.js(`location.hash = '#admin'`)
  await until('the Monitor tab in tab 2', () =>
    tab2.js(
      `[...document.querySelectorAll('.app-header a[data-view]')].some((a) => a.textContent === 'Monitor') || null`,
    ),
  )
  await tab2.js(
    `[...document.querySelectorAll('.app-header a[data-view]')].find((a) => a.textContent === 'Monitor').click()`,
  )
  const NOTE = `[...document.querySelectorAll('.stimuli button')].find((b) => /Test note|Note off/.test(b.textContent))`
  await until('the test note button', () =>
    tab2.js(`(${NOTE} && !${NOTE}.disabled) || null`),
  )
  await tab2.js(`${NOTE}.click()`)
  await drained(tab2, 'VERIFY, Live and the test note in the read-only tab')
  assert.deepEqual(
    await tab2.js('window.__sent'),
    [],
    'nor through VERIFY, Live or the test note',
  )
  assert.equal(
    await tab2.js('window.__ledLit'),
    false,
    'and its MIDI Out light never shows traffic: nothing was queued',
  )
  await tab2.js(`${NOTE}.click()`)
  await tab2.js(
    `[...document.querySelectorAll('.app-header a[data-view]')].find((a) => a.textContent === 'Editor').click(); location.hash = ''`,
  )

  await sleep(2000) // past tab 2's boot-time retries: the reload is what is tested
  await reloaded(() => cdp('Page.reload'), 'tab 1 reloaded', EDITOR)
  assert.equal(
    (await owner(tab1, 'tab 1 still the owner after its reload')).value,
    '60',
    'tab 1 reloads with its edit',
  )
  await readOnly(tab2, 'tab 2 still read-only: a reload hands nothing over')

  await drained(tab1, 'tab 1 with nothing left to send')
  assert.equal(
    (await leaving(tab1)).asks,
    false,
    'closing the owner with an empty MIDI Out queue asks nothing',
  )

  // a SYNC in flight when tab 2 takes over: tab 1 stops at the take-over, what it queued stays queued
  await js('window.__sent = []')
  await js(`document.querySelector('a[title="Sync MIDI"]').click()`)
  await until('the sync under way', () =>
    js('window.__sent.length > 3 || null'),
  )
  assert.deepEqual(
    await leaving(tab1),
    { asks: true, busy: true },
    'closing the owner mid-SYNC asks before leaving',
  )
  assert.equal(
    (await leaving(tab2)).asks,
    false,
    'closing the read-only tab during the SYNC asks nothing',
  )
  await takeOverIn(tab2)
  await readOnly(tab1, 'tab 1 read-only once taken over mid-SYNC')
  assert.deepEqual(
    await leaving(tab1),
    { asks: false, busy: true },
    'its queue still draining, the robbed tab asks nothing: none of it goes out',
  )
  assert.equal(
    (await owner(tab2, 'tab 2 to own the editor')).value,
    '60',
    "tab 2 takes over with tab 1's state, not the 20 it showed",
  )
  await readOnly(tab1, 'tab 1 read-only after the take-over')
  await setValue(tab2, 33)
  await drained(tab2, 'an edit in tab 2 after the take-over', true)
  const after2 = await saved()
  assert.notEqual(after2, after1, 'tab 2 now saves')
  assert.ok(
    (await tab2.js('window.__sent.length')) > 0,
    'tab 2 now talks to the module',
  )
  const atHandover = await js('window.__sent.length')
  await setValue(tab1, 99)
  await drained(tab1, 'an edit in tab 1 after the take-over')
  assert.equal(await saved(), after2, 'tab 1 saves nothing once taken over')
  assert.equal(
    await js('window.__sent.length'),
    atHandover,
    'nor sends anything, its SYNC included',
  )
  assert.ok(
    atHandover < 200,
    `the SYNC stopped at the take-over (${atHandover} CCs out)`,
  )

  // the new tab in front before tab 2 closes: shown instead, tab 1 would claim first (a CDP freeze
  // does not stop it, Chrome resumes a page it shows), so only the new tab's boot claim is checked
  const tab3 = await openPage()
  await until('tab 1 hidden behind the new tab', () =>
    js(`document.visibilityState === 'hidden' || null`),
  )
  await tab2.close()
  await load(tab3)
  assert.equal(
    (await owner(tab3, 'a new tab to own the editor once tab 2 closed')).value,
    '33',
  )
  await readOnly(tab1, 'tab 1, hidden all along, still read-only')
  // shown, and two focus events in one task: the second claim waits on the first, neither takes over
  await cdp('Page.bringToFront')
  await until('tab 1 shown', () =>
    js(`document.visibilityState === 'visible' || null`),
  )
  await js(
    `window.dispatchEvent(new Event('focus')); window.dispatchEvent(new Event('focus'))`,
  )
  await settle()
  await readOnly(tab1, 'tab 1 still read-only after focus while tab 3 owns')
  await owner(tab3, 'tab 3 still the owner')
  await tab3.close()
  // nobody owns it now: tab 1 takes it back the moment it is focused
  await cdp('Page.bringToFront')
  // the closed tab lets go a moment later: each focus tries again, as a user clicking back in would
  assert.equal(
    (
      await until('tab 1 to claim the free editor on focus', async () => {
        await js(`window.dispatchEvent(new Event('focus'))`)
        await sleep(100)
        const v = await view(tab1)
        return v.banner === null && !v.inert ? v : null
      }).catch(async (e) => {
        throw new Error(
          `${e.message}; locks ${await js('navigator.locks.query().then((q) => JSON.stringify(q))')}, ${JSON.stringify(await view(tab1))}, visibility ${await js('document.visibilityState')}`,
        )
      })
    ).value,
    '33',
    'with the last saved state',
  )

  // the loss this guards against: edit in A, add from a link in B, edit in A again
  const lib = FACTORY_SOUNDS
  await setValue(tab1, 70)
  await settle()
  const tabB = await openPage()
  // one TL away from the factory sound, which the library would reuse
  const bell = {
    ...lib[7],
    operators: lib[7].operators.map((o, i) =>
      i ? o : { ...o, tl: (o.tl + 1) % 128 },
    ),
  }
  await load(tabB, instrumentLinkUrl(`${ORIGIN}/`, 'Two Tab Bell', bell))
  await until('the card in tab B', () =>
    tabB.js(`!!document.querySelector('.instrument-card') || null`),
  )
  assert.deepEqual(
    await tabB.js(
      `[...document.querySelectorAll('.instrument-card footer button')].map((b) => b.textContent)`,
    ),
    [USE_THIS_TAB, 'Not now'],
    'a read-only tab offers the take-over before Add',
  )
  await takeOverIn(tabB)
  await until('Add in tab B', () =>
    tabB.js(
      `[...document.querySelectorAll('.instrument-card .card-actions button')].some((b) => b.textContent === 'Add to my library') || null`,
    ),
  )
  assert.equal((await view(tabB)).value, '70', "tab B took over with A's edit")
  await tabB.js(
    `[...document.querySelectorAll('.instrument-card .card-actions button')].find((b) => b.textContent === 'Add to my library').click()`,
  )
  await settle()
  const names = async () =>
    Object.values(JSON.parse(await saved()).library).map((e) => e.name)
  assert.ok((await names()).includes('Two Tab Bell'), 'B added the instrument')
  await setValue(tab1, 5)
  await settle()
  assert.ok(
    (await names()).includes('Two Tab Bell'),
    "A's later edit, made read-only, did not erase B's instrument",
  )
  await takeOverIn(tab1)
  await owner(tab1, 'A takes the editor back')
  await setValue(tab1, 71)
  await settle()
  assert.ok(
    (await names()).includes('Two Tab Bell'),
    "A's edit after taking over keeps B's instrument",
  )
  assert.equal(
    (await view(tab1)).value,
    '71',
    'and A edits on from what B saved',
  )
  await tabB.close()
  // the real prompt, behind a user gesture (it needs one): a reload mid-SYNC asks, an idle one not
  const prompts = leavePrompts.length
  const gesture = (expression) =>
    cdp('Runtime.evaluate', { expression, userGesture: true })
  const SYNC = `document.querySelector('a[title="Sync MIDI"]').click()`
  await gesture(SYNC)
  await until('the sync under way', () =>
    js('window.__sent.length > 3 || null'),
  )
  await reloaded(() => cdp('Page.reload'), 'tab 1 reloaded mid-SYNC', EDITOR)
  assert.equal(
    leavePrompts.length,
    prompts + 1,
    'a reload mid-SYNC brings up the leave-page prompt',
  )
  // the reloaded page claims the editor at boot, retrying while the old document lets go
  await owner(tab1, 'tab 1 to own the editor again after its reload')
  await gesture(SYNC)
  await until('the second sync under way', () =>
    js('window.__sent.length > 3 || null'),
  )
  await drained(tab1, 'tab 1 idle after its SYNC')
  await reloaded(() => cdp('Page.reload'), 'tab 1 reloaded idle', EDITOR)
  assert.equal(
    leavePrompts.length,
    prompts + 1,
    'a reload with the queue empty brings up none',
  )
  await cdp('Page.removeScriptToEvaluateOnNewDocument', {
    identifier: fake.identifier,
  })
  ok(
    'two tabs: the second opens read-only with the banner, saves and sends nothing; a reload keeps the owner; Use this tab takes over with the saved state and turns the other read-only; a closed owner frees it; only the owner with MIDI still queued asks before leaving; edit in A + add from a link in B + edit in A loses nothing',
  )
}

// Paste link in the library browser opens the card the address bar would; Ctrl+V does too
{
  await open(null)
  const lib = FACTORY_SOUNDS
  // unselected: a click on the selected cell opens the library
  await click(`document.querySelectorAll('.instruments-matrix td.cell')[4]`)
  await until('a saved state', () =>
    js(`localStorage.getItem(${SK.lastState})`),
  )
  const st = JSON.parse(await js(`localStorage.getItem(${SK.lastState})`))
  const patchUrl = patchLinkUrl(`${ORIGIN}/`, st.patches[st.pid], st.library)
  const sceneUrl = sceneLinkUrl(`${ORIGIN}/`, st.patches[st.pid], 1, st.library)
  const instUrl = instrumentLinkUrl(`${ORIGIN}/`, 'Pasted Pluck', lib[3])
  const FIELD = `document.querySelector('#browser .paste-link input')`
  // each open card by its own class: a scene card is also a patch card and an instrument card
  const CARDS = `[...document.querySelectorAll('.modal-content.instrument-card')].map((c) => '.' + [...c.classList].at(-1))`
  const notice = () =>
    js(`document.querySelector('.say-notice')?.textContent ?? ''`)
  const BROWSE = `document.querySelector('button[title="${TITLE.browse}"]')`
  const pasteIn = async (text) => {
    await click(BROWSE)
    await until('the paste field', () => js(`!!${FIELD} || null`))
    await js(
      `(() => { const i = ${FIELD}; Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(i, ${JSON.stringify(text)}); i.dispatchEvent(new Event('input', { bubbles: true })) })()`,
    )
    await click(`document.querySelector('#browser .paste-link button')`)
  }
  const notNow = async () => {
    await js(
      `[...document.querySelectorAll('.modal footer button')].find((b) => b.textContent === 'Not now').click()`,
    )
    await until('the card closed', async () =>
      (await js(CARDS)).length === 0 ? true : null,
    )
  }
  const query = (url) => new URL(url).search
  for (const [text, card] of [
    [instUrl, '.instrument-card'],
    [patchUrl, '.patch-card'],
    [sceneUrl, '.scene-card'],
    [query(instUrl), '.instrument-card'],
    [query(patchUrl).slice(1), '.patch-card'],
    [` ${query(sceneUrl)}\n`, '.scene-card'],
  ]) {
    await pasteIn(text)
    assert.deepEqual(
      await until(`${card} from ${text.slice(0, 40)}`, async () => {
        const c = await js(CARDS)
        return c.length ? c : null
      }),
      [card],
      `${text.slice(0, 40)}… opens ${card} and no other`,
    )
    assert.equal(
      await js(`!!document.querySelector('#browser')`),
      false,
      'the browser closes so the card is on top',
    )
    await notNow()
  }
  const pid = st.pid
  await pasteIn(sceneUrl)
  await until('the scene card', () =>
    js(`!!document.querySelector('.scene-card') || null`),
  )
  await click(
    `document.querySelector('.scene-card button[aria-label="Paste into scene C"]')`,
  )
  await until('the paste notice with Undo', () =>
    js(`!!document.querySelector('.say-notice .card-action') || null`),
  )
  await click(`document.querySelector('.say-notice .card-action')`)
  await until(
    'the scene back',
    async () => /^Undid: paste into scene C/.test(await notice()) || null,
  )
  assert.equal(
    JSON.parse(await js(`localStorage.getItem(${SK.lastState})`)).pid,
    pid,
  )

  const libSize = async () =>
    Object.keys(
      JSON.parse(await js(`localStorage.getItem(${SK.lastState})`)).library,
    ).length
  const n0 = await libSize()
  for (const [text, reason] of [
    ['hello there', /^Not an editor link/],
    ['https://example.com/?q=1', /^Not an editor link/],
    [`${ORIGIN}/?i=2.garbage`, /^This link is not a valid instrument/],
    ['?p=1.AAAA', /^This link is not a valid patch/],
    ['s=9.zz', /^This link is not a valid scene/],
  ]) {
    await pasteIn(text)
    assert.match(
      await until(`the rejection of ${text}`, async () => {
        const t = await notice()
        return reason.test(t) ? t : null
      }),
      reason,
    )
    assert.deepEqual(await js(CARDS), [], `${text} opens no card`)
    assert.deepEqual(
      await js(
        `({ open: !!document.querySelector('#browser'), field: ${FIELD}?.value ?? null })`,
      ),
      { open: true, field: text },
      `${text}: the library stays open with the field as pasted, beside the reason`,
    )
    await click(`document.querySelector('#browser button[title="Close"]')`)
  }
  assert.equal(await libSize(), n0, 'a rejected link adds nothing')

  // Ctrl+V with no text field focused: the clipboard's link opens its card
  const clip = (text) =>
    cdp('Runtime.evaluate', {
      userGesture: true,
      awaitPromise: true,
      expression: `(() => { const t = document.createElement('textarea'); t.value = ${JSON.stringify(text)}; document.body.append(t); t.select(); const ok = document.execCommand('copy'); t.remove(); document.activeElement?.blur(); return ok })()`,
    })
  await clip(patchUrl)
  await ctrl('v')
  assert.deepEqual(
    await until('the patch card from Ctrl+V', async () => {
      const c = await js(CARDS)
      return c.length ? c : null
    }),
    ['.patch-card'],
  )
  await notNow()
  await clip('just words')
  await ctrl('v')
  await sleep(300)
  assert.deepEqual(await js(CARDS), [], 'Ctrl+V of plain text opens nothing')
  // Ctrl+C on a cell writes its share link, the Instrument 🔗's, over the link copied before
  await clip(instUrl)
  await click(`document.querySelectorAll('.instruments-matrix td.cell')[5]`)
  await js(
    `(() => { const r = document.querySelectorAll('.channel .operator')[3].querySelectorAll('input[type=range]')[2]; Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(r, '44'); r.dispatchEvent(new Event('input', { bubbles: true })) })()`,
  )
  await until('the edit saved', async () => {
    const s = JSON.parse(await js(`localStorage.getItem(${SK.lastState})`))
    const c = s.patches[s.pid].scenes[0].channels[5]
    return c.operators.some((o) => Object.values(o).includes(44)) ? s : null
  })
  await js('document.activeElement?.blur()')
  await ctrl('c')
  await until(
    'the copy notice',
    async () => /^Copied .+ \(\*\)/.test(await notice()) || null,
  )
  // what the system clipboard holds, read the way a user would: pasted into a text field
  const clipboardText = async () => {
    await js(
      `(() => { const t = document.createElement('textarea'); t.id = 'clip-probe'; document.body.append(t); t.focus() })()`,
    )
    await ctrl('v')
    const v = await until('the clipboard pasted into the probe', () =>
      js(`document.querySelector('#clip-probe').value || null`),
    )
    await js(`document.querySelector('#clip-probe').remove()`)
    return v
  }
  const copiedLink = await clipboardText()
  const s1 = JSON.parse(await js(`localStorage.getItem(${SK.lastState})`))
  const { origin, ...sound } = s1.patches[s1.pid].scenes[0].channels[5]
  assert.deepEqual(
    instrumentLinkFromUrl(copiedLink),
    { name: s1.library[origin].name, instrument: sound },
    'the clipboard holds the link of the copied cell, unsaved edit included, bit-exact, named after its instrument',
  )
  await js(
    `window.__copied = []; Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { writeText: async (t) => { window.__copied.push(t) } } })`,
  )
  await currentAction(INST_LIB, 'share link')
  assert.equal(
    await until('the 🔗 link', () => js('window.__copied[0] ?? null')),
    copiedLink,
    'the same link the Instrument 🔗 copies for that cell',
  )
  // its own link pastes as a cell; any other link opens its card
  await click(`document.querySelectorAll('.instruments-matrix td.cell')[1]`)
  await js('document.activeElement?.blur()')
  await ctrl('v')
  await until(
    'the cell paste',
    async () => /^Pasted into the cell/.test(await notice()) || null,
  )
  assert.deepEqual(await js(CARDS), [], 'its own link opens no card')
  const s2 = JSON.parse(await js(`localStorage.getItem(${SK.lastState})`))
  assert.deepEqual(
    s2.patches[s2.pid].scenes[0].channels[1],
    s1.patches[s1.pid].scenes[0].channels[5],
    'the cell took the copy, origin and edit included',
  )
  await clip(
    `${copiedLink.slice(0, -1)}${copiedLink.endsWith('A') ? 'B' : 'A'}`,
  )
  await ctrl('v')
  await until(
    'the rejection of a damaged copy of the link',
    async () =>
      /^This link is not a valid instrument/.test(await notice()) || null,
  )
  await clip(instUrl)
  await ctrl('v')
  assert.deepEqual(
    await until('the card of a foreign link', async () => {
      const c = await js(CARDS)
      return c.length ? c : null
    }),
    ['.instrument-card'],
    'another link opens its card even right after a cell copy',
  )
  await notNow()
  // several cells selected: Ctrl+C copies the last one clicked, the one the 🔗 links
  const CELL = (i) =>
    `document.querySelectorAll('.instruments-matrix td.cell')[${i}]`
  await click(CELL(5))
  await click(CELL(2), 2)
  await until('cells 5 and 2 selected', () =>
    js(
      `(${CELL(5)}.classList.contains('active') && ${CELL(2)}.classList.contains('active') && document.querySelectorAll('.instruments-matrix td.cell.active').length === 2) || null`,
    ),
  )
  await js('document.activeElement?.blur()')
  await ctrl('c')
  await sleep(300)
  const multiLink = await clipboardText()
  await js('window.__copied = []')
  await currentAction(INST_LIB, 'share link')
  assert.equal(
    await until('the 🔗 link of the selection', () =>
      js('window.__copied[0] ?? null'),
    ),
    multiLink,
    'with two cells selected, Ctrl+C and the 🔗 link the same cell',
  )
  const s3 = JSON.parse(await js(`localStorage.getItem(${SK.lastState})`))
  const { origin: o2, ...sound2 } = s3.patches[s3.pid].scenes[0].channels[2]
  assert.deepEqual(
    instrumentLinkFromUrl(multiLink),
    { name: s3.library[o2].name, instrument: sound2 },
    'the last cell clicked (2), not the first selected (5)',
  )
  assert.notDeepEqual(
    s3.patches[s3.pid].scenes[0].channels[2],
    s3.patches[s3.pid].scenes[0].channels[5],
    'fixture: cells 2 and 5 hold different sounds',
  )
  await click(CELL(3))
  await click(CELL(4), 2)
  await js('document.activeElement?.blur()')
  await ctrl('v')
  await until('both cells filled', async () => {
    const s = JSON.parse(await js(`localStorage.getItem(${SK.lastState})`))
    const c = s.patches[s.pid].scenes[0].channels
    const want = JSON.stringify(s3.patches[s3.pid].scenes[0].channels[2])
    return JSON.stringify(c[3]) === want && JSON.stringify(c[4]) === want
      ? true
      : null
  })
  ok(
    "Paste link: the whole link or its query opens the instrument, patch or scene card the address bar would, the scene paste keeps its Undo; text that is no link and broken links are rejected with the address bar's words; Ctrl+V of a link opens its card; Ctrl+C on a cell puts its 🔗 link on the clipboard (bit-exact, edits included), and Ctrl+V of that same link pastes the cell; with several selected, Ctrl+C copies the last clicked, as the 🔗 does, and Ctrl+V fills every selected cell",
  )
}

// Tuning check: a fake interface plays the module's notes shifted by a chosen pattern; the
// verdict names that pattern, a recalibration that removes it is confirmed, and the editor's
// state and the module's last value of every CC are the editor's own afterwards
{
  await open(null)
  // two toggles of the browser leave the state as it was, now saved
  for (let i = 0; i < 2; i++) {
    await js(
      `document.querySelector('button[title="${TITLE.browse}"]').click()`,
    )
    await sleep(100)
  }
  await until('the state saved', () =>
    js(`localStorage.getItem(${SK.lastState}) !== null || null`),
  )
  const fake = await cdp('Page.addScriptToEvaluateOnNewDocument', {
    source: `(() => {
      window.__sent = []
      window.__hz = {}
      window.__cents = {}
      window.__afterCapture = null
      let tone = null
      const out = { id: 'out1', name: 'Fake Interface', state: 'connected', connection: 'open', type: 'output', send(d) {
        const m = Array.from(d); window.__sent.push(m)
        if (m[0] === 0xbf && m[1] === ${MidiCommands.SET_CALIBRATION_STEP} && m[2] === ${CAPTURE_RESTS_VALUE} && window.__afterCapture) window.__cents = window.__afterCapture
        if (!tone) return
        const t = tone.ctx.currentTime
        if ((m[0] & 0xf0) === 0x90 && m[2] > 0) {
          tone.osc.frequency.setValueAtTime(window.__hz[m[1]] * 2 ** ((window.__cents[m[1]] ?? 0) / 1200), t)
          tone.g.gain.setValueAtTime(0.3, t)
        } else if ((m[0] & 0xf0) === 0x80 || (m[0] & 0xf0) === 0x90) tone.g.gain.setValueAtTime(0, t)
      }, open: async () => out, close: async () => out, addEventListener() {}, removeEventListener() {} }
      const ma = { inputs: new Map(), outputs: new Map([['out1', out]]), sysexEnabled: true, onstatechange: null, addEventListener() {}, removeEventListener() {} }
      navigator.requestMIDIAccess = async () => ma
      navigator.mediaDevices.enumerateDevices = async () => [{ deviceId: 'in1', kind: 'audioinput', label: 'Fake Interface In', groupId: 'g' }]
      navigator.mediaDevices.getUserMedia = async (c) => {
        window.__constraints = c
        const ctx = new AudioContext()
        const osc = ctx.createOscillator(), g = ctx.createGain(), dst = ctx.createMediaStreamDestination()
        g.gain.value = 0
        osc.connect(g).connect(dst)
        osc.start()
        tone = { ctx, osc, g }
        return dst.stream
      }
    })()`,
  })
  const setSel = (sel, v) =>
    selectOption(js, `document.querySelector(${JSON.stringify(sel)})`, v, sel)
  const button = (txt) =>
    `[...document.querySelectorAll('.tuning-check button')].find((b) => b.textContent.trim() === ${JSON.stringify(txt)})`
  const verdict = () =>
    js(
      `[...document.querySelectorAll('.tuning-check .verdict h4')].map((h) => h.dataset.kind + ': ' + h.textContent.trim())[0] ?? null`,
    )
  const runIt = async (label) => {
    await until(`${label} enabled`, () =>
      js(`${button(label)}?.disabled === false || null`),
    )
    await js(`${button(label)}.click()`)
    await until(`${label} started`, () =>
      js(`!!document.querySelector('.tuning-check .status.busy') || null`),
    )
    await until(
      `${label} finished`,
      () => js(`!document.querySelector('.tuning-check .status.busy') || null`),
      120000,
    )
    const err = await js(
      `document.querySelector('.tuning-check .status.error')?.textContent ?? null`,
    )
    assert.equal(err, null, `the run failed: ${err}`)
  }
  // the module's last value per CC equals what a full sync of the editor's state sends
  const moduleMatchesEditor = async (what) => {
    const st = JSON.parse(await js(`localStorage.getItem(${SK.lastState})`))
    const want = new Map(
      buildStateMessages(st)
        .filter(([ch]) => ch !== 15)
        .map(([ch, cc, v]) => [`${ch}:${cc}`, v]),
    )
    const last = new Map()
    for (const m of await js('window.__sent'))
      if ((m[0] & 0xf0) === 0xb0 && (m[0] & 0x0f) !== 15)
        last.set(`${m[0] & 0x0f}:${m[1]}`, m[2])
    const off = [...last].filter(([k, v]) => want.has(k) && want.get(k) !== v)
    assert.deepEqual(
      off,
      [],
      `${what}: the module is left with values the editor doesn't hold`,
    )
    assert.ok(last.size > 200, `${what}: only ${last.size} CCs seen`)
  }
  await cdp('Page.navigate', { url: `${ORIGIN}/system` })
  await until('the public System page', () =>
    js(`!!document.querySelector('details.flasher.firmware') || null`),
  )
  assert.equal(
    await js(`document.querySelectorAll('.tuning-check').length`),
    0,
    'the tuning check is admin-only until measured on a module: absent without #admin',
  )
  await cdp('Page.navigate', { url: `${ORIGIN}/system#admin` })
  await until('the tuning check under #admin', () =>
    js(`!!document.querySelector('details.flasher.tuning-check') || null`),
  )
  await until('the MIDI output', () =>
    js(
      `[...document.querySelectorAll('.system-midi select option')].some((o) => o.value === 'out1') || null`,
    ),
  )
  await unfold()
  await setSel('.system-midi select', 'out1')
  await js(
    `window.__hz = ${JSON.stringify(Object.fromEntries(TEST_NOTES.map((n) => [n, modelHz(n)])))}`,
  )
  await until('the fake input listed', () =>
    js(
      `[...document.querySelectorAll('.tuning-check select[aria-label="Audio input"] option')].some((o) => o.value === 'in1') || null`,
    ),
  )
  await setSel('.tuning-check select[aria-label="Audio input"]', 'in1')
  const before = await js(`localStorage.getItem(${SK.lastState})`)

  // a unit that plays the firmware's frequencies exactly
  // the verdict box shows only the title, the cause and the remedies; the numbers wait under Details
  const box = () =>
    js(
      `(() => { const v = document.querySelector('.tuning-check .verdict'); const d = v.querySelector('details.verdict-details'); return { lines: v.innerText.split('\\n').map((l) => l.trim()).filter(Boolean), open: d.open, hidden: d.textContent } })()`,
    )
  const shoot = async (name) => {
    if (!process.env.TUNING_SHOT_DIR) return
    await cdp('Emulation.setDeviceMetricsOverride', {
      width: 1400,
      height: 900,
      deviceScaleFactor: 1,
      mobile: false,
    })
    const r = await js(
      `(() => { const t = document.querySelector('details.tuning-check').getBoundingClientRect(); return { x: t.x + scrollX, y: t.y + scrollY, width: t.width, height: t.height } })()`,
    )
    const shot = await cdp('Page.captureScreenshot', {
      format: 'png',
      clip: { ...r, scale: 1 },
      captureBeyondViewport: true,
    })
    writeFileSync(
      join(process.env.TUNING_SHOT_DIR, `tuning-${name}.png`),
      Buffer.from(shot.data, 'base64'),
    )
    await cdp('Emulation.clearDeviceMetricsOverride')
  }
  await runIt('Check tuning')
  assert.match(
    await verdict(),
    /^in-tune: /,
    'the firmware model itself reads in tune',
  )
  {
    const b = await box()
    assert.equal(b.lines.length, 2, `pass box: ${b.lines.join(' | ')}`)
    assert.match(
      b.lines[0],
      /^✓ In tune: every note within ±\d+ c of the firmware$/,
    )
    assert.equal(b.lines[1], 'Details')
    assert.equal(b.open, false, 'Details starts closed')
    assert.match(
      b.hidden,
      /Per note vs A4 = 440 Hz/,
      'Details holds the readings',
    )
    await shoot('pass')
  }
  const c = await js('window.__constraints.audio')
  assert.deepEqual(
    [c.echoCancellation, c.noiseSuppression, c.autoGainControl, c.deviceId],
    [false, false, false, { exact: 'in1' }],
    'the input is opened raw, on the chosen device',
  )
  assert.equal(
    await js(`localStorage.getItem(${SK.lastState})`),
    before,
    'the editor state is byte-identical after a run',
  )
  await moduleMatchesEditor('after a run')

  // every note 4 counts sharp, gone after recalibrating: the loop confirms the rest was off
  await js(
    `window.__cents = ${JSON.stringify(Object.fromEntries(TEST_NOTES.map((n) => [n, 50])))}; window.__afterCapture = {}; window.__sent = []`,
  )
  await runIt('Measure again')
  const off = await verdict()
  assert.match(
    off,
    /^offset: ! The whole module is \+50 c sharp \(every note the same\)$/,
    `a constant +50 c reads as an offset: ${off}`,
  )
  {
    const b = await box()
    assert.deepEqual(
      [b.lines.length, b.lines[0], b.lines.slice(2)],
      [
        6,
        '! The whole module is +50 c sharp (every note the same)',
        [
          'All CV cables are unplugged and the three trimmers are centered',
          'Recalibrate rests and measure again',
          'Centre fine tuning and measure again',
          'Details',
        ],
      ],
      `fail box: ${b.lines.join(' | ')}`,
    )
    assert.match(b.lines[1], /^Most likely .*Try in order:$/, b.lines[1])
    assert.equal(b.open, false, 'Details starts closed')
    for (const what of [
      /Per note vs A4 = 440 Hz/,
      /Against the firmware's own frequencies/,
      /step\(s\) of 12\.5 c/,
      /The editor last sent transpose/,
      /Expected error ±/,
    ])
      assert.match(b.hidden, what, `Details holds ${what}`)
    await shoot('fail')
  }
  assert.equal(
    await js(`${button('Recalibrate rests and measure again')}.disabled`),
    true,
    'no recalibration before the no-cables box',
  )
  await js(
    `document.querySelector('.tuning-check .remedy input[type=checkbox]').click()`,
  )
  await runIt('Recalibrate rests and measure again')
  const change = await js(
    `document.querySelector('.tuning-check .change')?.textContent ?? ''`,
  )
  assert.match(
    change,
    /Confirmed: the stored pitch rest was off by 4 ADC count/,
    change,
  )
  assert.match(await verdict(), /^in-tune: /, 'in tune after the recalibration')
  assert.equal(
    await js(`localStorage.getItem(${SK.lastState})`),
    before,
    'still byte-identical after the remedy',
  )
  await moduleMatchesEditor('after the remedy')

  // the user's own sound: Init plays CONCERT_MUL like the test tone
  await runIt('Also measure my current sound')
  const mine = await js(
    `[...document.querySelectorAll('.tuning-check .verdict h4')][1]?.textContent ?? ''`,
  )
  assert.match(mine, /exactly where the module does/, mine)
  await moduleMatchesEditor('after measuring the user sound')
  await cdp('Page.removeScriptToEvaluateOnNewDocument', {
    identifier: fake.identifier,
  })
  ok(
    'tuning check: absent without #admin; raw input on the chosen device; in tune, +50 c offset and its recalibration confirmed as 4 counts, the user sound compared; state byte-identical and every CC back to the editor value',
  )
}

// MIDI Out keeps its pace in a hidden tab: Chrome runs a hidden page's timers once a second
{
  const FAKE_OUT = `(() => {
    window.__sent = []
    const out = { id: 'tout', name: 'Tab Out', state: 'connected', connection: 'open', type: 'output', send(d) { window.__sent.push(Array.from(d)) }, open: async () => out, close: async () => out, addEventListener() {}, removeEventListener() {} }
    const ma = { inputs: new Map(), outputs: new Map([['tout', out]]), sysexEnabled: true, onstatechange: null, addEventListener() {}, removeEventListener() {} }
    navigator.requestMIDIAccess = async () => ma
  })()`
  const fake = await cdp('Page.addScriptToEvaluateOnNewDocument', {
    source: FAKE_OUT,
  })
  await open(null)
  await js(
    `localStorage.setItem(${JSON.stringify(STORAGE_KEY.midiOutId)}, 'tout')`,
  )
  const EDITOR = `!!document.querySelector('button[title="${TITLE.browse}"]')`
  await reloaded(() => cdp('Page.reload'), 'the editor after reload', EDITOR)
  const RATE_WINDOW_MS = 2000
  const rate = async () => {
    await js('window.__sent = []')
    await js(`document.querySelector('a[title="Sync MIDI"]').click()`)
    await sleep(RATE_WINDOW_MS)
    return (await js('window.__sent.length')) / (RATE_WINDOW_MS / 1000)
  }
  const visible = await rate()
  await drainWire(js, 'window.__sent.length', {
    what: 'the first SYNC',
    sends: false,
  })
  const front = await openPage()
  await front.cdp('Page.bringToFront')
  await until('the editor hidden behind another tab', () =>
    js(`document.visibilityState === 'hidden' || null`),
  )
  await sleep(1500)
  const hidden = await rate()
  await cdp('Page.bringToFront')
  await front.close()
  await cdp('Page.removeScriptToEvaluateOnNewDocument', {
    identifier: fake.identifier,
  })
  assert.ok(
    visible > 50,
    `fixture: a visible tab sends ${visible} messages/s at the Normal speed`,
  )
  assert.ok(
    hidden > visible / 2,
    `a SYNC from a hidden tab crawls at ${hidden} messages/s against ${visible} visible: its pump runs on throttled page timers`,
  )
  ok(
    `MIDI Out paced the same in a hidden tab (${hidden}/s) as in a visible one (${visible}/s)`,
  )
}

// a full storage: the edit is kept in the page and the user is told, with a backup to download
{
  await open(null)
  const notice = () =>
    js(`document.querySelector('.storage-notice')?.textContent ?? null`)
  await pickAlgorithm(5)
  await sleep(300)
  assert.equal(await notice(), null, 'fixture: no notice while saving works')
  // fill the origin: another app on it, or a library grown to the quota
  await js(
    `(() => { let s = 'x'.repeat(1 << 20), n = 0; for (;;) { try { localStorage.setItem('zz-fill-' + n++, s) } catch { s = s.slice(s.length >> 1); if (s.length < 8) break } } })()`,
  )
  // a second selected cell: the save grows past what is left
  await click(
    `document.querySelectorAll('.instruments-matrix tbody tr')[1].querySelectorAll('td.cell')[1]`,
    2,
  )
  const REFUSED =
    /^Your changes are not being saved: the browser refused to store them \(QuotaExceededError/
  const said = await untilText('the storage notice', notice, REFUSED)
  await js(
    `Object.keys(localStorage).filter((k) => k.startsWith('zz-fill-')).forEach((k) => localStorage.removeItem(k))`,
  )
  assert.match(
    said,
    REFUSED,
    'an edit the browser refused to store must say so',
  )
  assert.equal(
    await js(
      `[...document.querySelectorAll('.storage-notice button')].map((b) => b.textContent).join()`,
    ),
    'Download backup',
  )
  // every key that failed is written again: the selection and the last clicked cell
  await click(
    `document.querySelectorAll('.instruments-matrix tbody tr')[0].querySelectorAll('td.cell')[0]`,
  )
  await until('the notice gone once the saves succeed', async () =>
    (await notice()) === null ? true : null,
  )
  ok(
    'a full storage: the next edit shows «Your changes are not being saved» with Download backup; saves that succeed later clear it',
  )
}

// MIDI Out: «Not Connected» is a pick that survives a reload; a device unplugged and back is picked
// again in the same render that lists it, so Live neither lets go of it nor takes it twice
{
  const TWO_OUTS = `(() => {
    window.__sent = []
    const mk = (id) => { const o = { id, name: 'Out ' + id, state: 'connected', connection: 'open', type: 'output', send(d) { window.__sent.push([id, ...d]) }, open: async () => o, close: async () => o, addEventListener() {}, removeEventListener() {} }; return o }
    const outs = { o1: mk('o1'), o2: mk('o2') }
    const ma = { inputs: new Map(), outputs: new Map(Object.entries(outs)), sysexEnabled: true, onstatechange: null, addEventListener() {}, removeEventListener() {} }
    window.__unplug = (id) => { outs[id].state = 'disconnected'; ma.outputs.delete(id); ma.onstatechange?.({ port: outs[id] }) }
    window.__replug = (id) => { outs[id].state = 'connected'; ma.outputs.set(id, outs[id]); ma.onstatechange?.({ port: outs[id] }) }
    navigator.requestMIDIAccess = async () => ma
  })()`
  const fake = await cdp('Page.addScriptToEvaluateOnNewDocument', {
    source: TWO_OUTS,
  })
  await open(null)
  const EDITOR = `!!document.querySelector('button[title="${TITLE.browse}"]')`
  await reloaded(() => cdp('Page.reload'), 'the editor with two Outs', EDITOR)
  const pick = (v) =>
    selectOption(js, `document.querySelector('select.out')`, v, 'MIDI Out')
  const out = () => js(`document.querySelector('select.out').value`)
  await until('both Outs listed', () =>
    js(`document.querySelectorAll('select.out option').length === 3 || null`),
  )
  await pick('o1')
  await until('o1 picked', async () => ((await out()) === 'o1' ? true : null))
  // Live on o1, o1 unplugged and back: no release, one take
  const LIVE = `document.querySelector('nav.section-bar button[aria-label="live"]')`
  const liveFrom = await js('window.__sent.length')
  await click(LIVE)
  await drainWire(js, 'window.__sent.length', {
    what: 'Live on o1',
    sends: true,
    from: liveFrom,
  })
  await js(`window.__unplug('o1')`)
  await drainWire(js, 'window.__sent.length', {
    what: 'o1 unplugged',
    sends: false,
  })
  await js('window.__sent = []')
  await js(`window.__replug('o1')`)
  await drainWire(js, 'window.__sent.length', { what: 'o1 back', sends: true })
  const after = await js('window.__sent')
  const release = ['o1', 0xb0 + releaseMessage()[0], releaseMessage()[1], 0]
  assert.ok(
    !after.some((m) => JSON.stringify(m) === JSON.stringify(release)),
    `o1 back with Live on: it was sent a release of W, then taken again: ${JSON.stringify(after)}`,
  )
  assert.equal(
    after.filter((m) => m[2] === followMessage(0, 0)[1]).length,
    1,
    `o1 back: Live takes W once: ${JSON.stringify(after)}`,
  )
  await click(LIVE)
  await pick('')
  await until('Not Connected picked', async () =>
    (await out()) === '' ? true : null,
  )
  await reloaded(() => cdp('Page.reload'), 'the editor reloaded', EDITOR)
  await until('both Outs listed after the reload', () =>
    js(`document.querySelectorAll('select.out option').length === 3 || null`),
  )
  await sleep(300)
  assert.equal(
    await out(),
    '',
    'Not Connected picked, then a reload: the editor picked the old device again',
  )
  await js('window.__sent = []')
  await pickAlgorithm(5)
  await drainWire(js, 'window.__sent.length', {
    what: 'an edit with Not Connected',
    sends: false,
  })
  assert.deepEqual(await js('window.__sent'), [], 'and an edit went out to it')

  await cdp('Page.removeScriptToEvaluateOnNewDocument', {
    identifier: fake.identifier,
  })
  await js(`localStorage.removeItem(${JSON.stringify(STORAGE_KEY.midiOutId)})`)
  ok(
    'MIDI Out: Not Connected survives a reload and sends nothing; a device unplugged and back with Live on hears no release, one take',
  )
}

// a take-over mid-SYNC: both tabs say the SYNC was cut short; the new owner sends it again only when asked
{
  const FAKE_OUT = `(() => {
    window.__sent = []
    const out = { id: 'tout', name: 'Tab Out', state: 'connected', connection: 'open', type: 'output', send(d) { window.__sent.push(Array.from(d)) }, open: async () => out, close: async () => out, addEventListener() {}, removeEventListener() {} }
    const ma = { inputs: new Map(), outputs: new Map([['tout', out]]), sysexEnabled: true, onstatechange: null, addEventListener() {}, removeEventListener() {} }
    navigator.requestMIDIAccess = async () => ma
  })()`
  const EDITOR = `!!document.querySelector('button[title="${TITLE.browse}"]')`
  const NOTICE = `document.querySelector('.send-cut-notice')?.textContent ?? null`
  const fake = await cdp('Page.addScriptToEvaluateOnNewDocument', {
    source: FAKE_OUT,
  })
  await open(null)
  await js(
    `localStorage.setItem(${JSON.stringify(STORAGE_KEY.midiOutId)}, 'tout'); localStorage.setItem(${JSON.stringify(STORAGE_KEY.speedPreset)}, 'slow')`,
  )
  await reloaded(() => cdp('Page.reload'), 'the editor after reload', EDITOR)
  const other = await openPage()
  await other.cdp('Page.addScriptToEvaluateOnNewDocument', { source: FAKE_OUT })
  await other.cdp('Page.navigate', { url: `${ORIGIN}/` })
  await until('the editor in the other tab', () => other.js(EDITOR))
  await until('the other tab read-only', () =>
    other.js(`!!document.querySelector('.tab-notice') || null`),
  )
  await cdp('Page.bringToFront')
  await js('window.__sent = []')
  await js(`document.querySelector('a[title="Sync MIDI"]').click()`)
  await until('the SYNC under way', () =>
    js('window.__sent.length > 3 || null'),
  )
  assert.equal(
    await other.js(NOTICE),
    null,
    'fixture: no notice before the take-over',
  )
  await other.js(
    `[...document.querySelectorAll('.tab-notice button')].find((b) => b.textContent === ${JSON.stringify(USE_THIS_TAB)}).click()`,
  )
  const CUT = /^A SYNC from the other tab was cut short when this tab took over/
  const LOST =
    /^A SYNC from this tab did not reach the module: the editor is open in another tab/
  const there = await untilText(
    "the new owner's notice",
    () => other.js(NOTICE),
    CUT,
  )
  const here = await untilText("the old owner's notice", () => js(NOTICE), LOST)
  assert.match(
    there,
    CUT,
    'the tab that took over says nothing of the SYNC it cut short',
  )
  assert.match(
    here,
    LOST,
    'the tab taken over says nothing of the SYNC it could not finish',
  )
  await drainWire(other.js, 'window.__sent.length', {
    what: 'the new owner',
    sends: false,
  })
  assert.equal(
    await other.js('window.__sent.length'),
    0,
    'the new owner resends nothing on its own',
  )
  await other.js(
    `[...document.querySelectorAll('.send-cut-notice button')].find((b) => b.textContent === ${JSON.stringify(SEND_SYNC)}).click()`,
  )
  await until('the SYNC sent again from the new owner', () =>
    other.js('window.__sent.length > 3 || null'),
  )
  assert.equal(await other.js(NOTICE), null, 'Send SYNC closes the notice')
  await other.close()
  await js(
    `localStorage.removeItem(${JSON.stringify(STORAGE_KEY.speedPreset)})`,
  )
  await cdp('Page.removeScriptToEvaluateOnNewDocument', {
    identifier: fake.identifier,
  })
  ok(
    'a take-over mid-SYNC: the old owner says its SYNC did not reach the module, the new owner says it was cut short and sends it again only on Send SYNC',
  )
}

// an older editor tab taking over a newer save: the save is kept aside beside an earlier one, and said
{
  const EDITOR = `!!document.querySelector('button[title="${TITLE.browse}"]')`
  const v14 = JSON.stringify({ ...JSON.parse(fixtureV15), version: 14 })
  await open(null)
  await js(`localStorage.setItem(${SK.unreadable}, ${JSON.stringify(v14)})`)
  await reloaded(() => cdp('Page.reload'), 'the editor', EDITOR)
  await pickAlgorithm(5)
  await until('a save', () => js(`localStorage.getItem(${SK.lastState})`))
  const other = await openPage()
  await other.cdp('Page.navigate', { url: `${ORIGIN}/` })
  await until('the editor in the other tab', () => other.js(EDITOR))
  await until('the other tab read-only', () =>
    other.js(`!!document.querySelector('.tab-notice') || null`),
  )
  const RESCUE = `document.querySelector('.rescue-notice')?.textContent ?? null`
  assert.match(
    (await other.js(RESCUE)) ?? 'no notice',
    /^Your saved editor state could not be loaded here/,
    'fixture: before the take-over, the other tab shows the notice for the one earlier save',
  )
  // this tab stands for a newer editor: it saves a version this build cannot read
  await js(
    `(() => { const s = JSON.parse(localStorage.getItem(${SK.lastState})); s.version = ${CURRENT + 1}; s.patches[s.pid].name = 'MY WORK'; localStorage.setItem(${SK.lastState}, JSON.stringify(s)) })()`,
  )
  await other.js(
    `[...document.querySelectorAll('.tab-notice button')].find((b) => b.textContent === ${JSON.stringify(USE_THIS_TAB)}).click()`,
  )
  await until('the other tab owns it', () =>
    other.js(`!document.querySelector('.tab-notice') || null`),
  )
  const kept = () =>
    other.js(
      `[localStorage.getItem(${SK.unreadable}), localStorage.getItem(${SK.unreadableMore})].join('\\n')`,
    )
  // the boot notice for the one earlier save shows first; the take-over turns it into two
  const notice = await untilText(
    'the rescue notice after the take-over',
    () => other.js(RESCUE),
    TWO_SAVES_KEPT,
  )
  assert.match(
    notice,
    TWO_SAVES_KEPT,
    'the take-over set the newer save aside without a word',
  )
  // an edit saves the fresh state over lastState: the newer save must still be kept
  await other.js(
    `document.querySelector('.algo-grid [aria-label="algorithm 1"]').click()`,
  )
  await sleep(400)
  const after = await kept()
  assert.ok(
    after.includes('MY WORK'),
    'the newer save is gone: the older tab wrote over it and kept nothing',
  )
  assert.ok(after.startsWith(`${v14}\n`), 'and the earlier one kept')

  // no room to keep it aside: then lastState itself is never written over
  await cdp('Page.bringToFront')
  await js(
    `[...document.querySelectorAll('.tab-notice button')].find((b) => b.textContent === ${JSON.stringify(USE_THIS_TAB)}).click()`,
  )
  await until('this tab owns it', () =>
    js(`!document.querySelector('.tab-notice') || null`),
  )
  await js(
    `(() => { const s = JSON.parse(localStorage.getItem(${SK.lastState})); s.version = ${CURRENT + 1}; s.patches[s.pid].name = 'MY OTHER WORK'; localStorage.setItem(${SK.lastState}, JSON.stringify(s)) })()`,
  )
  await other.js(
    `(() => { let s = 'x'.repeat(1 << 20), n = 0; for (;;) { try { localStorage.setItem('zz-fill-' + n++, s) } catch { s = s.slice(s.length >> 1); if (s.length < 8) break } } })()`,
  )
  await other.js(
    `[...document.querySelectorAll('.tab-notice button')].find((b) => b.textContent === ${JSON.stringify(USE_THIS_TAB)}).click()`,
  )
  await until('the other tab owns it again', () =>
    other.js(`!document.querySelector('.tab-notice') || null`),
  )
  await other.js(`localStorage.removeItem('zz-fill-0')`)
  await other.js(
    `document.querySelector('.algo-grid [aria-label="algorithm 2"]').click()`,
  )
  await sleep(400)
  const last = await other.js(`localStorage.getItem(${SK.lastState})`)
  await other.js(
    `Object.keys(localStorage).filter((k) => k.startsWith('zz-fill-')).forEach((k) => localStorage.removeItem(k))`,
  )
  assert.ok(
    last.includes('MY OTHER WORK'),
    'a newer save that could not be kept aside was written over',
  )
  await other.close()
  await cdp('Page.bringToFront')
  await open(null)
  ok(
    'an older tab taking over a newer save keeps it aside beside an earlier one and shows the rescue notice; with no room to keep it, it never writes over it',
  )
}

// Kits: a scene kit fills the selected cell's scene, undoable; a patch kit adds a
// patch; Set SEQ writes the staircase and nothing else. What reaches the module is the state diff.
{
  const fake = await cdp('Page.addScriptToEvaluateOnNewDocument', {
    source: `(() => {
      window.__sent = []
      const out = { id: 'pout', name: 'Preset Out', state: 'connected', connection: 'open', type: 'output', send(d) { window.__sent.push(Array.from(d)) }, open: async () => out, close: async () => out, addEventListener() {}, removeEventListener() {} }
      const ma = { inputs: new Map(), outputs: new Map([['pout', out]]), sysexEnabled: true, onstatechange: null, addEventListener() {}, removeEventListener() {} }
      navigator.requestMIDIAccess = async () => ma
    })()`,
  })
  const PRESET_FILE = JSON.parse(
    readFileSync(new URL('../src/scenePresets.json', import.meta.url), 'utf8'),
  )
  const kit = PRESET_FILE.scenes.find((s) => s.name === 'Drum Kit')
  const band = PRESET_FILE.patches.find((p) => p.name === 'Band')
  assert.ok(kit && band, 'fixture: Drum Kit and Band are in the preset file')
  const saved = () => js(`JSON.parse(localStorage.getItem(${SK.lastState}))`)
  const noticeText = () =>
    js(`document.querySelector('.say-notice')?.textContent ?? ''`)
  const gridCell = (sid, cid) =>
    `document.querySelectorAll('.instruments-matrix tbody tr')[${sid}].querySelectorAll('td.cell')[${cid}]`
  const setTl = (v) =>
    js(
      `(() => { const r = document.querySelectorAll('.channel .operator')[3].querySelectorAll('input[type=range]')[2]; Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(r, '${v}'); r.dispatchEvent(new Event('input', { bubbles: true })) })()`,
    )
  const presetLink = (name) =>
    `[...document.querySelectorAll('#browser [data-ui="kits"] nav a')].find((a) => a.textContent === ${JSON.stringify(name)})`
  const setSeq = `document.querySelector('#browser button[aria-label="set seq one voice per step"]')`
  // the CCs sent since the last reset, last value per channel:cc, and the commands
  const sentCcs = () =>
    js(
      `(() => { const m = {}; for (const d of window.__sent) if ((d[0] & 0xf0) === 0xb0) m[(d[0] & 15) + ':' + d[1]] = d[2]; return m })()`,
    )
  const sentCmds = () =>
    js(
      `window.__sent.filter((d) => (d[0] & 0xf0) === 0xb0 && (d[0] & 15) === ${COMMANDS_CHANNEL}).map((d) => [d[1], d[2]])`,
    )
  // what an edit from `a` to `b` must send: the full-sync parameter CCs that differ (commands apart)
  const params = (s) =>
    buildStateMessages(s).filter(([ch]) => ch !== COMMANDS_CHANNEL)
  const diffCcs = (a, b) => {
    const was = new Map(params(a).map(([ch, cc, v]) => [`${ch}:${cc}`, v]))
    const want = {}
    for (const [ch, cc, v] of params(b))
      if (was.get(`${ch}:${cc}`) !== v) want[`${ch}:${cc}`] = v
    return want
  }
  const settle = (what, sends = false) =>
    drainWire(js, 'window.__sent.length', { what, sends })
  const sceneOrigins = (s, sid) =>
    s.patches[s.pid].scenes[sid].channels.map((c) => s.library[c.origin].name)

  // a fixture state: scene C's 4th cell selected, an odd sequence, SEQ off, a MIDI Out
  await open(null)
  await click(gridCell(2, 3))
  const fresh = await until('the fresh state saved', saved)
  const fixture = structuredClone(fresh)
  fixture.settings.pm = 2
  fixture.settings.stp = 3
  fixture.settings.sequence = fixture.settings.sequence.map((row, v) =>
    row.map((_, s) => (v === 0 && s < 4 ? 1 : v === 5 && s === 9 ? 1 : 0)),
  )
  fixture.patches[fixture.pid].scenes[2].lfo = 5
  await open(JSON.stringify(fixture))
  await js(
    `localStorage.setItem(${JSON.stringify(STORAGE_KEY.midiOutId)}, 'pout')`,
  )
  await reloaded(
    () => cdp('Page.reload'),
    'the editor with the fake MIDI Out',
    `!!document.querySelector('button[title="${TITLE.browse}"]')`,
  )
  assert.deepEqual(
    (await saved()).selection,
    [{ sid: 2, cid: 3 }],
    'fixture: C4 selected',
  )
  await setTl(41)
  const base = await until('C4 edited and saved', async () => {
    const s = await saved()
    return s?.patches[s.pid].scenes[2].channels[3].operators[3].tl === 41
      ? s
      : null
  })

  // three tabs; Kits lists the presets, each with its ▶, and is the only one with Set SEQ
  await click(
    `document.querySelector('nav.section-bar button[title="${TITLE.browse}"]')`,
  )
  await until('the library window', () =>
    js(`!!document.querySelector('#browser') || null`),
  )
  assert.deepEqual(
    await js(
      `[...document.querySelectorAll('#browser .browser-tabs a')].map((a) => [a.dataset.tab, a.textContent])`,
    ),
    Object.entries(BROWSER_TABS),
    'the tabs: Instruments, Kits, Copy from Patch',
  )
  assert.equal(await activeTab(), 'instruments')
  assert.ok(
    await js(
      `![...document.querySelectorAll('#browser nav select option')].some((o) => o.value === 'SCENES')`,
    ),
    'the Category list has no SCENES',
  )
  assert.equal(await js(`!!${setSeq}`), false, 'no Set SEQ outside Kits')
  const views = () =>
    js(
      `[!!document.querySelector('#browser nav select'), !!document.querySelector('#browser [data-ui="kits"]'), !!document.querySelector('#browser td.cell'), document.querySelectorAll('#browser .instrument-entry a[data-name="Init"]').length]`,
    )
  const barTop = () =>
    js(
      `Math.round(document.querySelector('#browser .browser-tabs').getBoundingClientRect().top)`,
    )
  const tops = { instruments: await barTop() }
  await click(browserTab('kits'))
  await until('the presets listed', () =>
    js(`!!${presetLink('Drum Kit')} || null`),
  )
  assert.equal(await activeTab(), 'kits')
  tops.kits = await barTop()
  assert.deepEqual(
    await views(),
    [false, true, false, 0],
    'Kits: only the kits',
  )
  await click(browserTab('patch'))
  await until('the patch cells', () =>
    js(`!!document.querySelector('#browser td.cell') || null`),
  )
  assert.deepEqual(
    await views(),
    [false, false, true, 0],
    'Copy from Patch: only the cells',
  )
  tops.patch = await barTop()
  assert.deepEqual(
    new Set(Object.values(tops)).size,
    1,
    `the tab bar moves between tabs: ${JSON.stringify(tops)}`,
  )
  await click(browserTab('instruments'))
  await until('the instruments', () =>
    js(`!!document.querySelector('#browser nav select') || null`),
  )
  assert.deepEqual(
    await views(),
    [true, false, false, 1],
    'Instruments: the select and the library',
  )
  await click(browserTab('kits'))
  await until('the presets listed again', () =>
    js(`!!${presetLink('Drum Kit')} || null`),
  )
  assert.deepEqual(
    await js(
      `[...document.querySelectorAll('#browser [data-ui="kits"] h4')].map((h) => h.textContent)`,
    ),
    ['Scene kits → voices 1–6 of scene C'],
    'the patch kits moved to the Patch Library',
  )
  assert.deepEqual(
    await js(
      `[...document.querySelectorAll('#browser [data-ui="kits"] nav a')].map((a) => a.textContent).sort()`,
    ),
    PRESET_FILE.scenes.map((s) => s.name).sort(),
    'every scene kit is listed, nothing else',
  )
  const kitPlay = (name) =>
    `${presetLink(name)}.closest('nav').querySelector('button.preview')`
  assert.deepEqual(
    await js(
      `[...document.querySelectorAll('#browser [data-ui="kits"] nav.instrument-entry')].filter((n) => { const b = n.querySelector('button.preview'); return !b || getComputedStyle(b).visibility !== 'visible' || !b.getBoundingClientRect().width }).map((n) => n.querySelector('a').textContent)`,
    ),
    [],
    'every kit has a visible ▶',
  )
  await click(kitPlay('Drum Kit'))
  await until('Drum Kit previewing', () =>
    js(`${kitPlay('Drum Kit')}.classList.contains('playing') || null`),
  )
  assert.equal(
    await js(`${kitPlay('Drum Kit')}.getAttribute('aria-label')`),
    'stop',
  )
  await click(kitPlay('Drum Kit'))
  assert.equal(
    await js(
      `document.querySelectorAll('#browser button.preview.playing').length`,
    ),
    0,
    'a click on ■ stops the kit',
  )
  const afterPreview = await saved()
  assert.deepEqual(
    [afterPreview.patches, afterPreview.settings],
    [base.patches, base.settings],
    'a kit preview changes nothing',
  )
  assert.equal(
    await js(`${presetLink('Drum Kit')}.title`),
    '',
    'a kit has no tooltip',
  )
  assert.equal(
    await js(`${setSeq}.title`),
    TITLE.seqOneVoicePerStep,
    'Set SEQ shows in Kits, its tooltip saying it is module-wide',
  )
  assert.match(TITLE.seqOneVoicePerStep, /whole module/)

  // over the unsaved edit in C: no question; C's six voices are the kit, nothing else moves, the module gets exactly the difference
  await js(
    `window.__asked = []; window.confirm = (m) => (window.__asked.push(m), false); window.__sent = []`,
  )
  await js(`${presetLink('Drum Kit')}.click()`)
  const filled = await until('Drum Kit saved into C', async () => {
    const s = await saved()
    return sceneOrigins(s, 2).join() === kit.voices.join() ? s : null
  })
  await settle('Drum Kit into C', true)
  for (const sid of [0, 1, 3])
    assert.deepEqual(
      filled.patches[filled.pid].scenes[sid],
      base.patches[base.pid].scenes[sid],
      `scene ${'ABCD'[sid]} untouched`,
    )
  assert.equal(filled.patches[filled.pid].scenes[2].lfo, 5, "C's LFO kept")
  assert.deepEqual(
    filled.patches[filled.pid].routing,
    base.patches[base.pid].routing,
    'routing untouched',
  )
  assert.deepEqual(filled.settings, base.settings, 'settings untouched')
  filled.patches[filled.pid].scenes[2].channels.forEach((c, cid) => {
    const { origin, ...sound } = c
    assert.deepEqual(
      sound,
      filled.library[origin].instrument,
      `C${cid + 1} is the library ${kit.voices[cid]}, unedited`,
    )
  })
  const want = diffCcs(base, filled)
  assert.ok(Object.keys(want).length > 20, 'fixture: the kit changes many CCs')
  assert.deepEqual(
    await sentCcs(),
    want,
    'the MIDI sent is exactly what changed in scene C',
  )
  assert.deepEqual(await sentCmds(), [], 'and no command')
  assert.deepEqual(await js('window.__asked'), [], 'no question asked')
  assert.match(
    await noticeText(),
    /^Drum Kit is in scene C of .*Undo/,
    'the notice names it and offers Undo',
  )
  assert.equal(
    (await saved()).selection.length,
    6,
    'scene C is selected, as after a scene paste',
  )
  assert.ok(await js(`!!document.querySelector('#browser')`), 'still open')

  // Undo puts C back, the unsaved edit included, and tells the module
  await js('window.__sent = []')
  await click(`document.querySelector('#browser .say-notice .card-action')`)
  const undone = await until('C restored', async () => {
    const s = await saved()
    return JSON.stringify(s.patches[s.pid]) ===
      JSON.stringify(base.patches[base.pid])
      ? s
      : null
  })
  await settle('undo of Drum Kit', true)
  assert.equal(
    undone.patches[undone.pid].scenes[2].channels[3].operators[3].tl,
    41,
    'the unsaved edit is back',
  )
  assert.deepEqual(await sentCcs(), diffCcs(filled, undone), 'undo sent')
  assert.match(await noticeText(), /^Undid: Drum Kit/)

  // Set SEQ: the staircase over 6 steps, the play mode and every other setting as they were
  await js('window.__sent = []')
  await click(setSeq)
  const seq = await until('the sequence saved', async () => {
    const s = await saved()
    return s.settings.stp === 5 ? s : null
  })
  await settle('Set SEQ', true)
  assert.deepEqual(
    seq.settings.sequence,
    Array.from({ length: 6 }, (_, v) =>
      Array.from({ length: 16 }, (_, s) => (s === v ? 1 : 0)),
    ),
    'voice v on step v, nothing else',
  )
  const { sequence: _s, stp: _t, ...otherNow } = seq.settings
  const { sequence: _b, stp: _u, ...otherBefore } = undone.settings
  assert.deepEqual(otherNow, otherBefore, 'no other setting moved')
  assert.equal(seq.settings.pm, 2, 'the play mode stays')
  assert.deepEqual(
    seq.patches,
    undone.patches,
    'the patches are not touched by Set SEQ',
  )
  const cmds = (await sentCmds()).map(([cmd, val]) => [
    cmd === MidiCommands.SET_SEQ_STEP_ON
      ? 'on'
      : cmd === MidiCommands.SET_SEQ_STEP_OFF
        ? 'off'
        : cmd,
    val >> 4,
    val & 15,
  ])
  assert.deepEqual(
    cmds.toSorted(),
    [
      ['off', 0, 1],
      ['off', 0, 2],
      ['off', 0, 3],
      ['off', 5, 9],
      ['on', 1, 1],
      ['on', 2, 2],
      ['on', 3, 3],
      ['on', 4, 4],
      ['on', 5, 5],
    ],
    'only the steps that change are sent, on or off',
  )
  const stpCc = getParamMidiCc('stp', 0, 0, 0)
  const paramCcs = Object.fromEntries(
    Object.entries(await sentCcs()).filter(
      ([k]) => !k.startsWith(`${COMMANDS_CHANNEL}:`),
    ),
  )
  assert.deepEqual(
    paramCcs,
    diffCcs(undone, seq),
    'the step count is sent, and no other parameter',
  )
  assert.ok(`${stpCc.ch}:${stpCc.cc}` in paramCcs, 'fixture: stp moved')
  assert.match(await noticeText(), /^SEQ set for the whole module/)

  // Clear every step, in SEQ mode: the module's CLEAR_SEQ once, and every step off in the editor
  const pmSelect = `[...document.querySelectorAll('.dropdown')].find((d) => d.querySelector('label').textContent === 'pm').querySelector('select')`
  const setPm = (v) =>
    js(
      `(() => { const s = ${pmSelect}; Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, 'value').set.call(s, '${v}'); s.dispatchEvent(new Event('change', { bubbles: true })) })()`,
    )
  const clearSteps = `document.querySelector('button[aria-label="Clear every step"]')`
  await setPm(PLAY_MODE_NAMES.indexOf('SEQ'))
  await until('the sequencer', () => js(`!!${clearSteps} || null`))
  await settle('SEQ mode')
  await js(`window.__sent = []; ${clearSteps}.click()`)
  const cleared = await until('the sequence cleared', async () => {
    const s = await saved()
    return s.settings.sequence.flat().every((v) => v === 0) ? s : null
  })
  await settle('Clear every step', true)
  assert.deepEqual(
    cleared.settings.sequence,
    seq.settings.sequence.map((steps) => steps.map(() => 0)),
    'every voice and step off, the shape kept',
  )
  assert.deepEqual(
    await sentCmds(),
    [[MidiCommands.CLEAR_SEQ, 127]],
    'one CLEAR_SEQ, nothing else on the commands channel',
  )
  await setPm(seq.settings.pm)
  await until('the play mode back', async () =>
    (await saved()).settings.pm === seq.settings.pm ? true : null,
  )

  // a patch preset, in the Patch Library: its ▶ plays and stops; a pick makes a new patch under
  // the asked name, the open one untouched; cancel adds none
  await closeLibrary(INST_LIB)
  await openLibrary(PATCH_LIB)
  await click(
    `document.querySelector('#patch-library .browser-tabs a[data-tab="kits"]')`,
  )
  const patchKit = (name) =>
    `[...document.querySelectorAll('#patch-library [data-ui="patch-kits"] nav a')].find((a) => a.textContent === ${JSON.stringify(name)})`
  const patchKitPlay = (name) =>
    `${patchKit(name)}.closest('nav').querySelector('button.preview')`
  await click(patchKitPlay('Band'))
  await until('Band previewing', () =>
    js(`${patchKitPlay('Band')}.classList.contains('playing') || null`),
  )
  await click(patchKitPlay('Band'))
  assert.equal(
    await js(
      `document.querySelectorAll('#patch-library button.preview.playing').length`,
    ),
    0,
    'a click on ■ stops the patch kit',
  )
  await js(`window.prompt = () => null`)
  await js(`${patchKit('Band')}.click()`)
  await sleep(200)
  assert.equal(
    Object.keys((await saved()).patches).length,
    Object.keys(seq.patches).length,
    'a cancelled name adds no patch',
  )
  await js(
    `window.__asked = []; window.prompt = (q, d) => (window.__asked.push([q, d]), d)`,
  )
  await js(`${patchKit('Band')}.click()`)
  const withBand = await until('the Band patch', async () => {
    const s = await saved()
    return s.pid !== seq.pid ? s : null
  })
  assert.deepEqual(await js('window.__asked'), [['Patch name:', 'Band']])
  assert.equal(withBand.patches[withBand.pid].name, 'Band')
  assert.deepEqual(
    withBand.patches[seq.pid],
    seq.patches[seq.pid],
    'the patch that was open is untouched',
  )
  band.scenes.forEach((name, sid) => {
    assert.deepEqual(
      sceneOrigins(withBand, sid),
      PRESET_FILE.scenes.find((s) => s.name === name).voices,
      `Band scene ${'ABCD'[sid]} is ${name}`,
    )
  })
  await js(`${patchKit('Band')}.click()`)
  const second = await until('a second Band', async () => {
    const s = await saved()
    return Object.keys(s.patches).length ===
      Object.keys(withBand.patches).length + 1
      ? s
      : null
  })
  assert.equal(second.patches[second.pid].name, 'Band (2)', 'a free name')
  assert.ok(await isOpen(PATCH_LIB), 'a patch kit leaves the Library open')
  await js(`window.confirm = () => true; window.prompt = (_, d) => d`)
  await closeLibrary(PATCH_LIB)
  await cdp('Page.removeScriptToEvaluateOnNewDocument', {
    identifier: fake.identifier,
  })
  ok(
    `kits: three tabs, each showing only its view; Kits lists ${PRESET_FILE.scenes.length} scene kits and the Patch Library ${PRESET_FILE.patches.length} patch kits, each with a ▶ that plays and stops; Drum Kit fills the selected scene C only (LFO, routing, settings kept), over an unsaved edit without asking, sends exactly the diff, Undo restores the edit and sends that diff; Set SEQ writes the staircase with 6 steps, sends only the changed steps, keeps the play mode; Clear every step sends one CLEAR_SEQ and zeroes the sequence; Band adds a patch (cancel adds none, a second gets a free name)`,
  )
}

// Ctrl+Z / Ctrl+Shift+Z / Ctrl+Y: one history for the grid, the instrument editor and the library;
// an undo reaches the module as an edit does, so what it holds always matches the editor
{
  const fake = await cdp('Page.addScriptToEvaluateOnNewDocument', {
    source: `(() => {
      window.__sent = []
      window.__asked = []
      window.confirm = (m) => (window.__asked.push(m), false)
      const out = { id: 'uout', name: 'Undo Out', state: 'connected', connection: 'open', type: 'output', send(d) { window.__sent.push(Array.from(d)) }, open: async () => out, close: async () => out, addEventListener() {}, removeEventListener() {} }
      const ma = { inputs: new Map(), outputs: new Map([['uout', out]]), sysexEnabled: true, onstatechange: null, addEventListener() {}, removeEventListener() {} }
      navigator.requestMIDIAccess = async () => ma
    })()`,
  })
  const saved = () => js(`JSON.parse(localStorage.getItem(${SK.lastState}))`)
  const notice = () =>
    js(`document.querySelector('.say-notice')?.textContent ?? ''`)
  const gridCell = (sid, cid) =>
    `document.querySelectorAll('.instruments-matrix tbody tr')[${sid}].querySelectorAll('td.cell')[${cid}]`
  const tlInput = `document.querySelectorAll('.channel .operator')[3].querySelectorAll('input[type=range]')[2]`
  const picker = `document.querySelector('section.instrument nav.section-bar > select')`
  const action = (title) =>
    `document.querySelector('section.instrument nav.section-bar button[title=${JSON.stringify(title)}]')`
  const cellOf = (s, sid, cid) => s.patches[s.pid].scenes[sid].channels[cid]
  const docOf = (s) => JSON.stringify([s.patches[s.pid], s.library])
  const params = (s) =>
    buildStateMessages(s).filter(([ch]) => ch !== COMMANDS_CHANNEL)
  const diffCcs = (a, b) => {
    const was = new Map(params(a).map(([ch, cc, v]) => [`${ch}:${cc}`, v]))
    const want = {}
    for (const [ch, cc, v] of params(b))
      if (was.get(`${ch}:${cc}`) !== v) want[`${ch}:${cc}`] = v
    return want
  }
  const settle = (what, sends = false, from = 0) =>
    drainWire(js, 'window.__sent.length', { what, sends, from })
  // the emulated module: the editor's state at load, then every parameter CC sent since
  let model = new Map()
  let fed = 0
  const feed = async () => {
    const sent = await js('window.__sent')
    for (const d of sent.slice(fed))
      if ((d[0] & 0xf0) === 0xb0 && (d[0] & 15) !== COMMANDS_CHANNEL)
        model.set(`${d[0] & 15}:${d[1]}`, d[2])
    fed = sent.length
  }
  const offModel = async () => {
    await feed()
    const s = await saved()
    return [
      s,
      params(s).filter(([ch, cc, v]) => model.get(`${ch}:${cc}`) !== v),
    ]
  }
  // waits for the module to catch up, then for the queue to drain: a later send must not undo it
  const inSync = async (what) => {
    await until(what, async () =>
      (await offModel())[1].length ? null : true,
    ).catch(() => {})
    await settle(what)
    const [s, off] = await offModel()
    assert.deepEqual(off, [], `${what}: the module holds what the editor shows`)
    return s
  }
  // the CCs sent by `run`, last value per channel:cc
  const sentBy = async (run, sends = true) => {
    await settle('before a step')
    await feed()
    const from = fed
    await run()
    await settle('a step', sends, from)
    const sent = await js('window.__sent')
    const m = {}
    for (const d of sent.slice(from))
      if ((d[0] & 0xf0) === 0xb0 && (d[0] & 15) !== COMMANDS_CHANNEL)
        m[`${d[0] & 15}:${d[1]}`] = d[2]
    return m
  }
  const changed = (from, what) =>
    until(what, async () => {
      const s = await saved()
      return docOf(s) !== docOf(from) ? s : null
    })
  const backTo = (to, what) =>
    until(what, async () => {
      const s = await saved()
      return docOf(s) === docOf(to) ? s : null
    })
  // a real drag on a range input: one press, moves through `at` (fractions of its width), one release
  const drag = async (input, at) => {
    const r = await js(
      `(() => { const e = ${input}; e.scrollIntoView({ block: 'center' }); const r = e.getBoundingClientRect(); return { x: r.x, y: r.y + r.height / 2, w: r.width } })()`,
    )
    const p = (f) => ({ x: r.x + r.w * f, y: r.y })
    const send = (type, f, buttons) =>
      cdp('Input.dispatchMouseEvent', {
        type,
        ...p(f),
        button: 'left',
        buttons,
        clickCount: type === 'mouseMoved' ? 0 : 1,
      })
    await send('mouseMoved', at[0], 0)
    await send('mousePressed', at[0], 1)
    for (const f of at.slice(1)) {
      await send('mouseMoved', f, 1)
      await sleep(30)
    }
    await send('mouseReleased', at.at(-1), 0)
  }

  await open(null)
  await js(
    `localStorage.setItem(${JSON.stringify(STORAGE_KEY.midiOutId)}, 'uout')`,
  )
  await reloaded(
    () => cdp('Page.reload'),
    'the editor with the fake MIDI Out',
    `!!document.querySelector('button[title="${TITLE.browse}"]')`,
  )
  await click(gridCell(0, 1))
  await click(gridCell(0, 0))
  const s0 = await until('the fresh state saved', saved)
  model = new Map(params(s0).map(([ch, cc, v]) => [`${ch}:${cc}`, v]))
  fed = 0
  await ctrl('z')
  await sleep(200)
  assert.equal(docOf(await saved()), docOf(s0), 'nothing to undo at load')

  // a drag is one step: one Ctrl+Z puts the slider where the drag began
  const tlAt = (s) => cellOf(s, 0, 0).operators[3].tl
  const tl0 = tlAt(s0)
  const tlSent = await sentBy(() => drag(tlInput, [0.2, 0.35, 0.5, 0.65, 0.8]))
  const dragged = await inSync('after the drag')
  assert.notEqual(tlAt(dragged), tl0, 'the drag moved TL')
  const tlKey = Object.keys(diffCcs(s0, dragged))
  assert.equal(tlKey.length, 1, 'the drag edits one parameter')
  const tlValues = (await js('window.__sent')).filter(
    (d) => `${d[0] & 15}:${d[1]}` === tlKey[0],
  ).length
  assert.ok(tlValues >= 3, `the drag sent ${tlValues} TL values, one per move`)
  assert.ok(tlSent[tlKey[0]] !== undefined)
  const undoSent = await sentBy(() => ctrl('z'))
  const undragged = await backTo(s0, 'one Ctrl+Z undoes the whole drag')
  assert.deepEqual(
    undoSent,
    diffCcs(dragged, undragged),
    'the undo sends TL back',
  )
  assert.match(await notice(), /^Undid: tl op 4/)
  await inSync('after undoing the drag')
  // two drags of the same slider are two steps
  await drag(tlInput, [0.2, 0.3])
  const firstDrag = await changed(s0, 'the first drag')
  await drag(tlInput, [0.6, 0.7])
  await changed(firstDrag, 'the second drag')
  await ctrl('z')
  await backTo(firstDrag, 'Ctrl+Z undoes the second drag only')
  await ctrl('z')
  await backTo(s0, 'and the next one the first')
  await inSync('after undoing two drags')

  // a pick over unsaved edits: no dialog; Ctrl+Z, with the picker still focused, brings the edits back
  await drag(tlInput, [0.3, 0.9])
  const edited = await changed(s0, 'A1 edited')
  await js(
    `(() => { const sel = ${picker}; sel.focus(); sel.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true })); const other = [...sel.options].find((o) => o.value && !o.selected && o.textContent === 'Harp').value; Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, 'value').set.call(sel, other); sel.dispatchEvent(new Event('change', { bubbles: true })) })()`,
  )
  const picked = await changed(edited, 'Harp picked')
  assert.equal(picked.library[cellOf(picked, 0, 0).origin].name, 'Harp')
  assert.deepEqual(await js('window.__asked'), [], 'no dialog')
  await inSync('after the pick')
  assert.equal(await js(`document.activeElement === ${picker}`), true)
  const pickUndo = await sentBy(() => ctrl('z'))
  const unpicked = await backTo(
    edited,
    'Ctrl+Z on the picker restores the edited sound',
  )
  assert.deepEqual(
    pickUndo,
    diffCcs(picked, unpicked),
    'the module gets the edited sound back',
  )
  assert.ok(
    Object.keys(pickUndo).length > 10,
    'fixture: Harp differs in many CCs',
  )
  assert.match(await notice(), /^Undid: Harp/)
  await ctrlShift('z')
  await backTo(picked, 'Ctrl+Shift+Z picks Harp again')
  assert.match(await notice(), /^Redid: Harp/)
  await ctrl('z')
  await backTo(edited, 'and Ctrl+Z again')
  await ctrl('y')
  await backTo(picked, 'Ctrl+Y redoes too')
  await inSync('after redo')

  // Ctrl+C / Ctrl+V into B2, undone and redone; a focused picker keeps Ctrl+C to itself
  await js('document.activeElement.blur()')
  await ctrl('c')
  await click(gridCell(1, 1))
  await ctrl('v')
  const pasted = await changed(picked, 'the paste')
  assert.deepEqual(cellOf(pasted, 1, 1), cellOf(pasted, 0, 0))
  await inSync('after the paste')
  const pasteUndo = await sentBy(() => ctrl('z'))
  await backTo(picked, 'Ctrl+Z undoes the paste')
  assert.deepEqual(
    pasteUndo,
    diffCcs(pasted, picked),
    'the module gets B2 back',
  )
  await ctrl('y')
  await backTo(pasted, 'Ctrl+Y pastes again')

  // the instrument editor: the algorithm, undone and redone, the module told each time
  const alOf = (s) => cellOf(s, 1, 1).al
  const nextAl = (alOf(pasted) + 1) % 8
  await pickAlgorithm(nextAl)
  const withAl = await changed(pasted, 'the algorithm picked')
  assert.equal(alOf(withAl), nextAl)
  const alUndo = await sentBy(() => ctrl('z'))
  await backTo(pasted, 'Ctrl+Z puts the algorithm back')
  assert.deepEqual(
    alUndo,
    diffCcs(withAl, pasted),
    'one CC: the algorithm back',
  )
  assert.equal(Object.keys(alUndo).length, 1)
  const alRedo = await sentBy(() => ctrlShift('z'))
  await backTo(withAl, 'Ctrl+Shift+Z sets it again')
  assert.deepEqual(alRedo, diffCcs(pasted, withAl), 'and the module hears it')
  await inSync('after the algorithm')

  // the library: Save as…, Save and rename are steps too; none of them sends a CC
  await js(`window.prompt = (_, d) => d`)
  const libSent = await sentBy(() => click(action(TITLE.copyInstrument)), false)
  const savedAs = await changed(withAl, 'Save as…')
  const copyId = cellOf(savedAs, 1, 1).origin
  assert.equal(savedAs.library[copyId].system, false, 'B2 plays the new copy')
  assert.deepEqual(libSent, {}, 'Save as sends nothing')
  await ctrl('z')
  const unsavedAs = await backTo(withAl, 'Ctrl+Z takes Save as… back')
  assert.equal(unsavedAs.library[copyId], undefined, 'the copy is gone')
  await ctrl('y')
  await backTo(savedAs, 'Ctrl+Y adds it again, same id')
  await drag(tlInput, [0.1, 0.4])
  const editedCopy = await changed(savedAs, 'the copy edited')
  await click(action(TITLE.save))
  const savedOver = await changed(editedCopy, 'Save')
  assert.deepEqual(
    savedOver.library[copyId].instrument.operators[3].tl,
    cellOf(editedCopy, 1, 1).operators[3].tl,
    'Save writes the edit into the library',
  )
  await ctrl('z')
  await backTo(
    editedCopy,
    'Ctrl+Z takes Save back: the library as it was, the cell still edited',
  )
  await openLibrary(INST_LIB)
  await js(`window.prompt = () => 'Undo Renamed'`)
  await clickRow(currentRow(INST_LIB), 'rename')
  const renamed = await changed(editedCopy, 'the rename')
  assert.equal(renamed.library[copyId].name, 'Undo Renamed')
  // Ctrl+Z in a text field is the field's
  await js(
    `(() => { const i = document.querySelector('#browser .paste-link input'); i.focus() })()`,
  )
  await ctrl('z')
  await sleep(200)
  assert.equal(
    docOf(await saved()),
    docOf(renamed),
    'Ctrl+Z in the link field leaves the library alone',
  )
  await js(`document.activeElement.blur()`)
  await ctrl('z')
  await backTo(editedCopy, 'Ctrl+Z takes the rename back')
  await closeLibrary(INST_LIB)
  await inSync('after the library steps')

  // a step only the patch it was made on undoes: switching patches leaves nothing to undo
  await js(`window.prompt = () => 'Undo Second'`)
  await openLibrary(PATCH_LIB)
  await click(
    `document.querySelector('#patch-library > nav .toolbar button[aria-label="new"]')`,
  )
  await closeLibrary(PATCH_LIB)
  const second = await until('the new patch', async () => {
    const s = await saved()
    return s.patches[s.pid].name === 'Undo Second' ? s : null
  })
  await inSync('after the switch')
  await ctrl('z')
  await sleep(300)
  assert.equal(
    JSON.stringify(await saved()),
    JSON.stringify(second),
    'nothing to undo after a switch',
  )

  // seeded fuzz: edits across the grid, the instrument editor and the library, Ctrl+Z/Shift+Z/Y and
  // patch switches, against a model of the two stacks; the module in sync after every step
  const seed = Number(process.env.UNDO_FUZZ_SEED ?? 2612)
  const rnd = rng(seed)
  const int = (n) => Math.floor(rnd() * n)
  const withPointer = (el) =>
    `${el}.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true }))`
  const FUZZ = [
    [
      'slider',
      async () => {
        const n = await js(
          `document.querySelectorAll('.channel input[type=range]').length`,
        )
        const el = `document.querySelectorAll('.channel input[type=range]')[${int(n)}]`
        await js(
          `(() => { const r = ${el}; ${withPointer('r')}; const v = Number(r.min) + ${rnd()} * (Number(r.max) - Number(r.min)); Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(r, String(Math.round(v))); r.dispatchEvent(new Event('input', { bubbles: true })) })()`,
        )
      },
    ],
    ['algorithm', () => pickAlgorithm(int(8))],
    [
      'pick',
      () =>
        js(
          `(() => { const sel = ${picker}; ${withPointer('sel')}; const o = [...sel.options].filter((o) => o.value); Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, 'value').set.call(sel, o[Math.floor(${rnd()} * o.length)].value); sel.dispatchEvent(new Event('change', { bubbles: true })) })()`,
        ),
    ],
    [
      'select',
      async () => {
        const [sid, cid] = [int(4), int(6)]
        if (!(await js(`${gridCell(sid, cid)}.classList.contains('active')`)))
          await click(gridCell(sid, cid), rnd() < 0.3 ? 2 : 0)
      },
    ],
    [
      'paste',
      async () => {
        await ctrl('c')
        const [sid, cid] = [int(4), int(6)]
        if (!(await js(`${gridCell(sid, cid)}.classList.contains('active')`)))
          await click(gridCell(sid, cid))
        await ctrl('v')
      },
    ],
    [
      'stereo',
      () =>
        click(
          `document.querySelectorAll('.instruments-matrix th .stereo .out')[${int(12)}]`,
        ),
    ],
    [
      'save as',
      async () => {
        if (await js(`${action(TITLE.copyInstrument)}.disabled`)) return
        await js(
          `window.prompt = () => 'Fuzz ${seed}-' + Math.random().toString(36).slice(2, 7)`,
        )
        await click(action(TITLE.copyInstrument))
      },
    ],
    [
      'save',
      async () =>
        (await js(`${action(TITLE.save)}.disabled`)) ||
        click(action(TITLE.save)),
    ],
    [
      'revert',
      async () =>
        (await js(`${action(TITLE.revert)}.disabled`)) ||
        click(action(TITLE.revert)),
    ],
    ['undo', () => ctrl('z')],
    ['undo', () => ctrl('z')],
    ['redo', () => ctrlShift('z')],
    ['redo', () => ctrl('y')],
    [
      'switch',
      () =>
        js(
          `(() => { const sel = document.querySelector('select[aria-label="patch"]'); const o = [...sel.options].find((o) => !o.selected); Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, 'value').set.call(sel, o.value); sel.dispatchEvent(new Event('change', { bubbles: true })) })()`,
        ),
    ],
  ]
  const STEPS = Number(process.env.UNDO_FUZZ_STEPS ?? 80)
  let past = []
  let future = []
  let cur = await saved()
  const counts = {}
  for (let step = 0; step < STEPS; step++) {
    const [name, run] = FUZZ[int(FUZZ.length)]
    counts[name] = (counts[name] ?? 0) + 1
    const where = `undo fuzz seed ${seed} step ${step} (${name})`
    await run()
    const s = await inSync(where)
    if (name === 'switch') {
      assert.notEqual(s.pid, cur.pid, `${where}: switched`)
      past = []
      future = []
    } else if (name === 'undo') {
      if (past.length) {
        future.push(cur)
        const want = past.pop()
        assert.equal(
          docOf(s),
          docOf(want),
          `${where}: back to the state before the step`,
        )
      } else assert.equal(docOf(s), docOf(cur), `${where}: nothing to undo`)
    } else if (name === 'redo') {
      if (future.length) {
        past.push(cur)
        const want = future.pop()
        assert.equal(docOf(s), docOf(want), `${where}: the step again`)
      } else assert.equal(docOf(s), docOf(cur), `${where}: nothing to redo`)
    } else if (docOf(s) !== docOf(cur)) {
      past.push(cur)
      future = []
    }
    cur = s
    assert.deepEqual(await js('window.__asked'), [], `${where}: no dialog`)
  }
  // all the way back, byte for byte, and all the way forward again
  const last = future[0] ?? cur
  const start = past[0] ?? cur
  const depth = past.length
  for (let i = 0; i <= depth; i++) await ctrl('z')
  assert.equal(
    docOf(await inSync('undo all')),
    docOf(start),
    `seed ${seed}: undo all reaches the segment's first state`,
  )
  for (let i = 0; i <= depth + future.length; i++) await ctrl('y')
  assert.equal(
    docOf(await inSync('redo all')),
    docOf(last),
    `seed ${seed}: redo all reaches the newest state`,
  )

  await js(`window.prompt = (_, d) => d`)
  await cdp('Page.removeScriptToEvaluateOnNewDocument', {
    identifier: fake.identifier,
  })
  ok(
    `undo: no dialog over unsaved edits; one Ctrl+Z per drag, pick (picker focused), paste, algorithm, Save as…, Save and rename; Ctrl+Shift+Z and Ctrl+Y redo; the module gets exactly the diff back; not from a text field; nothing to undo after a patch switch; fuzz seed ${seed}: ${STEPS} steps (${Object.entries(
      counts,
    )
      .map(([k, v]) => `${k} ${v}`)
      .join(
        ', ',
      )}) against a model of the stacks, the module in sync after each, undo all and redo all ${depth} deep byte-identical`,
  )
}

// a save from when the kits were the SCENES category opens on the Kits tab, the Category on ALL
{
  await open(null)
  await click(`document.querySelector('button[title="${TITLE.browse}"]')`)
  await click(`document.querySelector('#browser button[title="Close"]')`)
  const fresh = await until('a saved state', () =>
    js(`JSON.parse(localStorage.getItem(${SK.lastState}))`),
  )
  for (const [browserType, browserCategory, tab, category] of [
    ['library', 'SCENES', 'kits', 'ALL'],
    ['patch', 'SCENES', 'kits', 'ALL'],
    ['library', 'ARP', 'instruments', 'ALL'],
    ['library', 'BASS', 'instruments', 'BASS'],
    ['patch', 'BASS', 'patch', 'BASS'],
  ]) {
    await open(JSON.stringify({ ...fresh, browserType, browserCategory }))
    await click(`document.querySelector('button[title="${TITLE.browse}"]')`)
    const was = `${browserType}/${browserCategory}`
    assert.equal(
      await until('the browser', activeTab),
      tab,
      `saved ${was} opens on ${tab}`,
    )
    await click(browserTab('instruments'))
    assert.equal(
      await until('the Category', () =>
        js(`document.querySelector('#browser nav select')?.value`),
      ),
      category,
      `saved ${was}: the Category shows ${category}`,
    )
    await click(`document.querySelector('#browser button[title="Close"]')`)
  }
  ok(
    'saved browser views: SCENES opens Kits (Category ALL), an empty category ALL, library is Instruments, patch stays',
  )
}

assert.deepEqual(errors, [], `uncaught page errors: ${errors.join(' | ')}`)
console.log(
  `browser: ${groups} groups passed, no page errors (${detourErrors} on coverage's about:blank stop, not counted); ${leavePrompts.length} leave-page prompts accepted, after groups ${leavePrompts.join(', ') || '-'}`,
)
if (COVERAGE_DIR) await writeCoverage()
ws.close()
process.exit(0)
