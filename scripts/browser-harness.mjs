// The built editor in a headless Chrome with a fresh profile, driven over CDP.
// CHROME=/path overrides the lookup; without a Chrome it fails, never skips.
// BROWSER_COVERAGE=DIR: close() writes the page's V8 coverage there, for coverage.mjs browser DIR
// BROWSER_CPU_THROTTLE=N: the page runs N times slower, to shake out waits that race the editor
import { execFileSync, spawn } from 'node:child_process'
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  openSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { STORAGE_KEY } from '../src/utils/storage.ts'
import { coverageFile } from './suites.mjs'

// for page scripts: a module on firmware main unless the page saved another target
// a document without storage (about:blank, a sandboxed frame, a test that blocks it) is left alone
export const FW_MAIN_TARGET = `try { localStorage.getItem(${JSON.stringify(STORAGE_KEY.fwTarget)}) ?? localStorage.setItem(${JSON.stringify(STORAGE_KEY.fwTarget)}, '{"v":1,"version":"main","from":"pick"}') } catch {}`

// a Spanish browser: the pages still open in English, the default, until the switch says otherwise
export const SPANISH_BROWSER = ['--lang=es-AR', '--accept-lang=es-AR,es']
export const sleep = (ms) => new Promise((r) => setTimeout(r, ms))

// ready = serves a token only this build has: another checkout's server on the port must not pass
export const servesBuild = (outDir, origin) => {
  const token = `harness-${process.pid}-${Date.now()}.txt`
  writeFileSync(join(outDir, token), token)
  return () =>
    fetch(`${origin}/${token}`)
      .then((r) => r.text())
      .then((t) => t === token)
}
export async function until(what, fn, ms = 10000) {
  const end = Date.now() + ms
  for (;;) {
    const v = await fn().catch(() => undefined)
    if (v !== undefined && v !== null && v !== false) return v
    if (Date.now() > end) throw new Error(`timed out waiting for ${what}`)
    await sleep(50)
  }
}

// picks `value` in a <select> once it lists it: a value it lacks would leave it on its first option
export async function selectOption(js, select, value, what = select) {
  const v = JSON.stringify(String(value))
  await until(`${what}: option ${v}`, () =>
    js(
      `[...((${select})?.options ?? [])].some((o) => o.value === ${v}) || null`,
    ),
  )
  await js(
    `(() => { const s = ${select}; Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, 'value').set.call(s, ${v}); s.dispatchEvent(new Event('change', { bubbles: true })) })()`,
  )
  // a controlled select shows the pick once the store re-renders it
  await until(`${what}: the select to read ${v}`, () =>
    js(`(${select}).value === ${v} || null`),
  )
}

// page expressions: arm a one-shot flag on `target`'s own click, then read it
export const watchClick = (target) =>
  `(() => { window.__clickHit = false; (${target}).addEventListener('click', () => { window.__clickHit = true }, { capture: true, once: true }) })()`
export const CLICK_HIT = 'window.__clickHit'
// clicks `target` until its own listener sees the click, then waits for `done`; returns the drops
// The input ack follows dispatch: a click missing there was dropped, not slow
export async function clickThrough(js, click, target, done, what = target) {
  let dropped = 0
  for (;;) {
    await js(watchClick(target))
    await click(target)
    if (await js(CLICK_HIT)) break
    if (++dropped >= 5)
      throw new Error(`${what}: the browser dropped ${dropped} clicks`)
  }
  await until(`${what}: its effect after the click reached it`, () => js(done))
  return dropped
}

// the MIDI Out light: lit from the editor's first send until 80 ms after its CC queue empties
const OUT_LIGHT = `document.querySelector('.midi-panel i')`
// until the light is off and `count` (a page expression) still for quietMs; returns the count.
// sends: true also needs a message past `from`, so a queue that has not started yet is not drained
export async function drainWire(
  js,
  count,
  { what, sends, from = 0, quietMs = 500, ms = 60000 },
) {
  if (typeof sends !== 'boolean')
    throw new Error(`drainWire(${what}): say whether a send is expected`)
  const end = Date.now() + ms
  let last
  let moved = Date.now()
  let dark = Date.now()
  for (;;) {
    const { n, lit } = await js(
      `({ n: ${count}, lit: ${OUT_LIGHT}?.classList.contains('active') ?? null })`,
    )
    if (lit === null) throw new Error(`${what}: no MIDI Out light on the page`)
    if (!Number.isInteger(n)) throw new Error(`${what}: ${count} is ${n}`)
    const now = Date.now()
    if (n !== last) [last, moved, dark] = [n, now, now]
    if (lit) dark = now
    else if (now - dark >= quietMs && (!sends || n > from)) return n
    if (lit && now - moved > 3000)
      throw new Error(
        `${what}: the MIDI Out light on, nothing sent for 3 s (${n} out)`,
      )
    if (now > end)
      throw new Error(
        `${what}: ${sends && n <= from ? 'nothing sent' : 'still sending'} after ${ms / 1000} s (${n} out, from ${from})`,
      )
    await sleep(50)
  }
}

function findChrome() {
  if (process.env.CHROME) return process.env.CHROME
  for (const name of [
    'google-chrome',
    'google-chrome-stable',
    'chromium',
    'chromium-browser',
  ])
    try {
      return execFileSync('which', [name], { encoding: 'utf8' }).trim()
    } catch {}
  throw new Error('no Chrome/Chromium on PATH; set CHROME=/path/to/chrome')
}

export async function startBrowser({ port }) {
  const origin = `http://127.0.0.1:${port}`
  const work = mkdtempSync(join(tmpdir(), 'cv2612-browser-'))
  const procs = []
  const start = (name, cmd, args) => {
    const log = join(work, `${name}.log`)
    const child = spawn(cmd, args, {
      stdio: ['ignore', openSync(log, 'w'), openSync(log, 'a')],
      detached: true,
    })
    procs.push(child)
    return (what, fn, ms) =>
      until(
        what,
        async () => (child.exitCode !== null ? 'exited' : fn()),
        ms,
      ).then(
        (v) => {
          if (v === 'exited')
            throw new Error(
              `${name} exited before ${what}:\n${readFileSync(log, 'utf8').slice(-2000)}`,
            )
          return v
        },
        (e) => {
          throw new Error(
            `${name}: ${e.message}\n${readFileSync(log, 'utf8').slice(-2000)}`,
          )
        },
      )
  }
  const COVERAGE_DIR = process.env.BROWSER_COVERAGE
  const kill = () => {
    for (const p of procs)
      try {
        process.kill(-p.pid, 'SIGKILL')
      } catch {}
    rmSync(work, { recursive: true, force: true })
  }
  process.on('exit', kill)
  for (const sig of ['SIGINT', 'SIGTERM'])
    process.on(sig, () => process.exit(1))

  const VITE = new URL('../node_modules/vite/bin/vite.js', import.meta.url)
    .pathname
  const outDir = join(work, 'dist')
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
    String(port),
    '--strictPort',
    '--host',
    '127.0.0.1',
  ])
  await vite('vite preview', servesBuild(outDir, origin))

  const profile = join(work, 'profile')
  const chrome = start('chrome', findChrome(), [
    '--headless=new',
    '--remote-debugging-port=0',
    `--user-data-dir=${profile}`,
    '--no-first-run',
    '--mute-audio',
    ...SPANISH_BROWSER,
    '--window-size=1400,900',
    'about:blank',
  ])
  const portFile = join(profile, 'DevToolsActivePort')
  await chrome(
    'the DevTools port',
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
  const console_ = []
  const exceptions = []
  const requests = []
  const listeners = new Set()
  ws.onmessage = (m) => {
    const msg = JSON.parse(m.data)
    for (const fn of listeners) fn(msg)
    if (msg.id && pending.has(msg.id)) {
      const { resolve, reject } = pending.get(msg.id)
      pending.delete(msg.id)
      msg.error ? reject(new Error(msg.error.message)) : resolve(msg.result)
    } else if (msg.method === 'Page.javascriptDialogOpening') {
      console.error(
        `the page opened a ${msg.params.type} dialog: ${msg.params.message}`,
      )
      process.exit(1)
    } else if (msg.method === 'Runtime.exceptionThrown')
      exceptions.push(
        msg.params.exceptionDetails.exception?.description ??
          msg.params.exceptionDetails.text,
      )
    else if (msg.method === 'Runtime.consoleAPICalled')
      console_.push(
        `${msg.params.type}: ${msg.params.args.map((a) => a.value ?? a.description ?? '').join(' ')}`,
      )
    else if (msg.method === 'Network.responseReceived')
      requests.push(
        `${msg.params.response.status} ${msg.params.response.url.replace(origin, '')}`,
      )
  }
  const send = (method, params = {}) =>
    new Promise((resolve, reject) => {
      const id = nextId++
      const timer = setTimeout(() => {
        pending.delete(id)
        reject(new Error(`${method} got no answer in 15 s`))
      }, 15000)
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
  const takeCoverage = async () =>
    coverage.push(...(await send('Profiler.takePreciseCoverage')).result)
  const cdp = async (method, params = {}) => {
    if (
      COVERAGE_DIR &&
      (method === 'Page.navigate' || method === 'Page.reload')
    )
      await takeCoverage()
    return send(method, params)
  }
  if (COVERAGE_DIR) {
    await send('Profiler.enable')
    await send('Profiler.startPreciseCoverage', {
      callCount: true,
      detailed: true,
    })
  }
  const writeCoverage = async () => {
    await takeCoverage()
    const bundles = {}
    for (const r of coverage) {
      if (bundles[r.url] || !r.url.startsWith(origin)) continue
      const built = join(outDir, new URL(r.url).pathname)
      if (!existsSync(`${built}.map`)) continue
      bundles[r.url] = {
        base: pathToFileURL(built).href,
        lineLengths: readFileSync(built, 'utf8')
          .split('\n')
          .map((l) => l.length),
        map: JSON.parse(readFileSync(`${built}.map`, 'utf8')),
      }
    }
    // an empty file still says the suite ran measured: one on a static page runs no bundle
    const kept = coverage.filter((r) => bundles[r.url])
    mkdirSync(COVERAGE_DIR, { recursive: true })
    writeFileSync(
      join(COVERAGE_DIR, coverageFile(process.argv[1])),
      JSON.stringify({ result: kept, bundles }),
    )
  }
  const close = async () => {
    try {
      if (COVERAGE_DIR) await writeCoverage()
    } finally {
      kill()
    }
  }
  await cdp('Runtime.enable')
  await cdp('Network.enable')
  await cdp('Page.enable')
  if (process.env.BROWSER_CPU_THROTTLE)
    await cdp('Emulation.setCPUThrottlingRate', {
      rate: Number(process.env.BROWSER_CPU_THROTTLE),
    })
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
  const screenshot = async (file, width = 1400) => {
    await cdp('Emulation.setDeviceMetricsOverride', {
      width,
      height: 900,
      deviceScaleFactor: 1,
      mobile: width < 600,
    })
    await sleep(150)
    const { data } = await cdp('Page.captureScreenshot', {
      format: 'png',
      captureBeyondViewport: true,
    })
    writeFileSync(file, Buffer.from(data, 'base64'))
    await cdp('Emulation.clearDeviceMetricsOverride')
  }
  // the next event named `method`, e.g. Page.fileChooserOpened
  const next = (method) =>
    new Promise((resolve) => {
      const fn = (msg) => {
        if (msg.method !== method) return
        listeners.delete(fn)
        resolve(msg.params)
      }
      listeners.add(fn)
    })
  return {
    origin,
    cdp,
    js,
    next,
    screenshot,
    console: console_,
    exceptions,
    requests,
    close,
  }
}

// page code: the name field of Rename or Save as, typed and confirmed with what window.prompt answers (null: nothing)
export const TYPE_NAME = `(() => {
  const i = document.querySelector('.name-field input')
  if (!i) return null
  const answer = window.prompt('name', i.value)
  i.value = answer ?? i.value
  if (answer === null) i.blur()
  else i.form.requestSubmit()
  return true
})()`

// page code: picks `name` in the instrument or patch library, as Enter on its row, and closes it
const fromLibrary = (section, root) => (name) =>
  `(async () => {
  const settle = () => new Promise((r) => setTimeout(r, 30))
  document.querySelector('section.${section} nav.section-bar button[aria-label$=library]').click()
  await settle()
  const rows = [...document.querySelectorAll('${root} .instrument-entry > a')]
  const a = rows.find((a) => a.textContent === ${JSON.stringify(name)})
  if (!a) throw new Error('not in the library: ' + ${JSON.stringify(name)})
  a.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true }))
  a.click()
  await settle()
  document.querySelector('${root} .library-head .x-button')?.click()
  await settle()
})()`
export const LOAD_INSTRUMENT = fromLibrary('instrument', '#browser')
export const OPEN_PATCH = fromLibrary('patch', '#patch-library')
