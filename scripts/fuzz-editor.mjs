/*
 * Seeded UI fuzz: drives the built editor in headless Chrome as a user would (clicks, keys, drags,
 * sliders, selects, reloads, MIDI Outs switched and unplugged) and checks after every step what the
 * editor promises: no page error, a readable saved state that a reload keeps, a selection inside the
 * grid, CCs only where the protocol allows, the Live contract, Escape closing one popup.
 * It also writes the module's wire as a .stream for the firmware's test_editor_replay.cpp, with the
 * state a synced module must hold at each step.
 *
 *   node --experimental-transform-types scripts/fuzz-editor.mjs [--seed N] [--steps N] [--seconds S]
 *        [--url http://127.0.0.1:PORT] [--stream out.stream] [--runs N] [--fw <cv2612_fw checkout>] [--trace]
 * Without --url it builds and serves its own copy (FUZZ_PORT, default 4613).
 */
import assert from 'node:assert/strict'
import { execFileSync, spawn } from 'node:child_process'
import {
  copyFileSync,
  existsSync,
  mkdtempSync,
  openSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs'
import { tmpdir } from 'node:os'
import { basename, join } from 'node:path'
import {
  COMMANDS_CHANNEL,
  MidiCommands,
  SETTINGS_CHANNEL,
} from '../src/enums.ts'
import { TITLE } from '../src/section-actions.ts'
import { moduleStateBytes } from '../src/utils/checksum.ts'
import { MOD_W_CC, SCENE_W_CC } from '../src/utils/morphScenes.gen.ts'
import { SETTING_PARAM_MIDI_CC } from '../src/utils/settingsCC.ts'
import { STORAGE_KEY } from '../src/utils/storage.ts'
import {
  CLICK_HIT,
  drainWire,
  FW_MAIN_TARGET,
  servesBuild,
  watchClick,
} from './browser-harness.mjs'

const arg = (name, dflt) => {
  const i = process.argv.indexOf(`--${name}`)
  return i < 0 ? dflt : process.argv[i + 1]
}
const SEED = Number(arg('seed', Date.now() % 100000))
const STEPS = Number(arg('steps', 250))
const SECONDS = Number(arg('seconds', 150))
const RUNS = Number(arg('runs', 1))
const STREAM = arg('stream', '')
// a cv2612_fw checkout: each session's stream replays into its native test_editor_replay
const FW = arg('fw', '')
let URL_ARG = arg('url', '')
const TRACE = process.argv.includes('--trace')

const sleep = (ms) => new Promise((r) => setTimeout(r, ms))
const mulberry32 = (a) => () => {
  a = (a + 0x6d2b79f5) | 0
  let t = Math.imul(a ^ (a >>> 15), 1 | a)
  t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
  return ((t ^ (t >>> 14)) >>> 0) / 4294967296
}

const work = mkdtempSync(join(process.env.TMPDIR ?? tmpdir(), 'cv2612-fuzz-'))
const procs = []
const cleanup = () => {
  for (const p of procs)
    try {
      process.kill(-p.pid, 'SIGKILL')
    } catch {}
  rmSync(work, { recursive: true, force: true })
}
process.on('exit', cleanup)
for (const sig of ['SIGINT', 'SIGTERM']) process.on(sig, () => process.exit(1))
const start = (name, cmd, args) => {
  const log = join(work, `${name}.log`)
  const child = spawn(cmd, args, {
    stdio: ['ignore', openSync(log, 'w'), openSync(log, 'a')],
    detached: true,
  })
  procs.push(child)
  return child
}
async function until(what, fn, ms = 20000) {
  const end = Date.now() + ms
  for (;;) {
    const v = await fn().catch(() => undefined)
    if (v) return v
    if (Date.now() > end) throw new Error(`timed out waiting for ${what}`)
    await sleep(100)
  }
}

if (!URL_ARG) {
  const port = Number(process.env.FUZZ_PORT) || 4613
  const VITE = new URL('../node_modules/vite/bin/vite.js', import.meta.url)
    .pathname
  const out = join(work, 'dist')
  execFileSync(
    process.execPath,
    [VITE, 'build', '--outDir', out, '--logLevel', 'error'],
    { stdio: 'inherit' },
  )
  start('vite', process.execPath, [
    VITE,
    'preview',
    '--outDir',
    out,
    '--port',
    String(port),
    '--strictPort',
    '--host',
    '127.0.0.1',
  ])
  URL_ARG = `http://127.0.0.1:${port}`
  await until('vite preview', servesBuild(out, URL_ARG))
}

const findChrome = () => {
  if (process.env.CHROME) return process.env.CHROME
  for (const n of ['google-chrome', 'google-chrome-stable', 'chromium'])
    try {
      return execFileSync('which', [n], { encoding: 'utf8' }).trim()
    } catch {}
  throw new Error('fuzz-editor: no Chrome on PATH; set CHROME=/path')
}

// ---- the page's MIDI: two outputs, every byte kept per output across reloads ----
const STUB = `(() => {
  const keep = () => sessionStorage.setItem('wire', JSON.stringify(window.__wire))
  window.__wire = JSON.parse(sessionStorage.getItem('wire') || '{"mod":[],"other":[]}')
  window.__answer = { prompt: 'Fuzz', confirm: true }
  window.__dialogs = []
  window.prompt = (m, d) => { window.__dialogs.push('prompt'); return window.__answer.prompt === undefined ? d : window.__answer.prompt }
  window.confirm = (m) => { window.__dialogs.push('confirm'); return window.__answer.confirm }
  window.alert = (m) => { window.__dialogs.push('alert:' + m) }
  const plugged = JSON.parse(sessionStorage.getItem('plugged') || '{"mod":true,"other":true}')
  const mk = (id, name) => ({ id, name, manufacturer: 'fuzz', state: plugged[id] ? 'connected' : 'disconnected', connection: 'open', type: 'output',
    send(b) { if (this.state !== 'connected') throw new Error('send on a closed port'); window.__wire[id].push(...b); keep() },
    open: async function () { return this }, close: async function () { return this }, addEventListener() {}, removeEventListener() {} })
  const outs = { mod: mk('mod', 'CV2612 (fuzz)'), other: mk('other', 'Other synth (fuzz)') }
  const ma = { inputs: new Map(), outputs: new Map(Object.entries(outs).filter(([k]) => plugged[k])), onstatechange: null, addEventListener() {}, removeEventListener() {} }
  window.__plug = (id, on) => { plugged[id] = on; sessionStorage.setItem('plugged', JSON.stringify(plugged)); const o = outs[id]; o.state = on ? 'connected' : 'disconnected'; on ? ma.outputs.set(id, o) : ma.outputs.delete(id); ma.onstatechange?.({ port: o }) }
  navigator.requestMIDIAccess = async () => ma
})()`

const chrome = findChrome()
const prof = join(work, 'profile')
start('chrome', chrome, [
  '--headless=new',
  '--remote-debugging-port=0',
  `--user-data-dir=${prof}`,
  '--no-first-run',
  '--mute-audio',
  '--autoplay-policy=no-user-gesture-required',
  '--window-size=1500,1000',
  'about:blank',
])
const pf = join(prof, 'DevToolsActivePort')
await until(
  'Chrome DevTools port',
  async () => existsSync(pf) && readFileSync(pf, 'utf8').includes('\n'),
  30000,
)
const devPort = readFileSync(pf, 'utf8').split('\n')[0]
const target = await until('a page target', () =>
  fetch(`http://127.0.0.1:${devPort}/json/list`)
    .then((r) => r.json())
    .then((l) => l.find((t) => t.type === 'page')),
)
const ws = new WebSocket(target.webSocketDebuggerUrl)
await new Promise((r, j) => {
  ws.onopen = r
  ws.onerror = j
})
let nextId = 0
const pend = new Map()
const pageErrors = []
let leavePrompts = 0
const consoleErrors = []
ws.onmessage = (m) => {
  const d = JSON.parse(m.data)
  if (d.method === 'Runtime.exceptionThrown')
    pageErrors.push(
      d.params.exceptionDetails.exception?.description ??
        d.params.exceptionDetails.text,
    )
  if (
    d.method === 'Runtime.consoleAPICalled' &&
    ['error', 'warning'].includes(d.params.type)
  )
    consoleErrors.push(
      `${d.params.type}: ${d.params.args.map((a) => a.value ?? a.description).join(' ')}`,
    )
  // the leave-page prompt of a reload mid-SYNC is the editor's; left as a user would, and counted
  if (
    d.method === 'Page.javascriptDialogOpening' &&
    d.params.type === 'beforeunload'
  ) {
    leavePrompts++
    cdp('Page.handleJavaScriptDialog', { accept: true })
  } else if (d.method === 'Page.javascriptDialogOpening')
    pageErrors.push(`a native ${d.params.type} dialog: ${d.params.message}`)
  const p = pend.get(d.id)
  if (p) {
    pend.delete(d.id)
    d.error ? p.reject(new Error(d.error.message)) : p.resolve(d.result)
  }
}
const cdp = (method, params = {}) =>
  new Promise((resolve, reject) => {
    const id = ++nextId
    const timer = setTimeout(() => {
      pend.delete(id)
      reject(new Error(`${method}: no answer in 20 s (a stuck page?)`))
    }, 20000)
    pend.set(id, {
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
const js = async (e) => {
  const r = await cdp('Runtime.evaluate', {
    expression: e,
    awaitPromise: true,
    returnByValue: true,
  })
  if (r.exceptionDetails)
    throw new Error(
      `page threw on ${e.slice(0, 100)}: ${r.exceptionDetails.exception?.description ?? r.exceptionDetails.text}`,
    )
  return r.result.value
}
await cdp('Runtime.enable')
await cdp('Page.enable')
await cdp('Page.addScriptToEvaluateOnNewDocument', { source: STUB })
// --fw replays the wire against firmware main
await cdp('Page.addScriptToEvaluateOnNewDocument', { source: FW_MAIN_TARGET })

const q = (s) => `document.querySelector(${JSON.stringify(s)})`
const LIVE = q('nav.section-bar button[aria-label="live"]')
const ready = () =>
  until('the editor', () => js(`!!${LIVE} && !!${q('nav.midi select.out')}`))
const reload = async () => {
  await js('window.__beforeReload = true')
  await cdp('Page.reload')
  await until('the reload', () => js(`!window.__beforeReload && !!${LIVE}`))
}
// both outputs: the light covers whichever the editor sends to
const drain = () =>
  drainWire(js, 'window.__wire.mod.length + window.__wire.other.length', {
    what: 'a fuzz step',
    sends: false,
    quietMs: 250,
  })

// ---- input ----
const mouse = (type, [x, y], modifiers = 0, clickCount = 1) =>
  cdp('Input.dispatchMouseEvent', {
    type,
    x,
    y,
    modifiers,
    button: 'left',
    clickCount: type === 'mouseMoved' ? 0 : clickCount,
  })
// null when the element is not on top at its centre: a hidden one would get a click at 0,0
const center = (sel) =>
  js(
    `(async () => { const e = ${sel}; if (!e) return null; e.scrollIntoView({ block: 'center' }); await new Promise(requestAnimationFrame); const r = e.getBoundingClientRect(); if (!r.width || !r.height) return null; const x = r.x + Math.min(r.width / 2, 20), y = r.y + r.height / 2; const top = document.elementFromPoint(x, y); return top && (e.contains(top) || top.contains(e)) ? [x, y] : null })()`,
  )
const click = async (sel, modifiers = 0) => {
  const at = await center(sel)
  if (!at) return false
  await mouse('mouseMoved', at, modifiers)
  await mouse('mousePressed', at, modifiers)
  await mouse('mouseReleased', at, modifiers)
  return true
}
const dblclick = async (sel, modifiers = 0) => {
  const at = await center(sel)
  if (!at) return false
  await mouse('mouseMoved', at, modifiers)
  for (const n of [1, 2]) {
    await mouse('mousePressed', at, modifiers, n)
    await mouse('mouseReleased', at, modifiers, n)
  }
  return true
}
const key = async (k, modifiers = 0) => {
  for (const type of ['keyDown', 'keyUp'])
    await cdp('Input.dispatchKeyEvent', {
      type,
      key: k,
      code: k.length === 1 ? `Key${k.toUpperCase()}` : k,
      windowsVirtualKeyCode:
        k === 'Escape' ? 27 : k.toUpperCase().charCodeAt(0),
      modifiers,
    })
}
const selectValue = (sel, v) =>
  js(
    `(() => { const s = ${sel}; if (!s || s.disabled) return false; Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, 'value').set.call(s, ${JSON.stringify(String(v))}); s.dispatchEvent(new Event('change', { bubbles: true })); return true })()`,
  )
const options = (sel) => js(`[...(${sel})?.options ?? []].map((o) => o.value)`)
const cellSel = (sid, cid) =>
  `document.querySelectorAll('.instruments > table.instruments-matrix tbody tr')[${sid}]?.querySelectorAll('td.cell')[${cid}]`

// ---- what the editor shows and holds ----
const savedState = () =>
  js(`localStorage.getItem(${JSON.stringify(STORAGE_KEY.lastState)})`)
const ui = () =>
  js(`(() => {
    const live = ${LIVE}
    const out = ${q('nav.midi select.out')}
    const lit = [...document.querySelectorAll('.instruments > table.instruments-matrix td.scene button')].map((b) => b.classList.contains('sounding'))
    return {
      live: live?.getAttribute('aria-pressed') === 'true',
      liveDisabled: !!live?.disabled,
      out: out?.value ?? null,
      outs: [...(out?.options ?? [])].map((o) => o.value),
      lit: lit.flatMap((on, i) => on ? [i] : []),
      browser: !!document.querySelector('#browser'),
      patchLibrary: !!document.querySelector('#patch-library'),
      browserType: document.querySelector('#browser .browser-tabs a.active')?.dataset.tab ?? null,
      modals: document.querySelectorAll('.modal').length,
      card: document.querySelectorAll('.instrument-card, .patch-card').length,
      holding: !!document.querySelector('button.hold.playing'),
      learn: !!document.querySelector('.learn-hint'),
      selected: document.querySelectorAll('.instruments > table.instruments-matrix td.cell.active').length,
      tab: document.querySelector('.app-header a[data-view].active')?.textContent.trim(),
      lastCell: localStorage.getItem(${JSON.stringify(STORAGE_KEY.lastCell)}),
      modPlugged: JSON.parse(sessionStorage.getItem('plugged') || '{"mod":true}').mod,
    }
  })()`)

// ---- one seeded session ----
const ALLOWED_COMMANDS = new Set(
  Object.values(MidiCommands).filter((v) => typeof v === 'number'),
)
const SETTING_CCS = new Set(Object.values(SETTING_PARAM_MIDI_CC))
const hex = (b) => b.map((x) => x.toString(16).padStart(2, '0')).join('')

async function session(seed) {
  const rnd = mulberry32(seed)
  const pick = (a) => a[Math.floor(rnd() * a.length)]
  const int = (n) => Math.floor(rnd() * n)
  const failures = []
  const fail = (step, label, msg) => {
    failures.push(`seed ${seed} step ${step} (${label}): ${msg}`)
  }

  await cdp('Page.navigate', { url: URL_ARG })
  await ready()
  await js(
    `localStorage.clear(); sessionStorage.clear(); window.__wire = { mod: [], other: [] }`,
  )
  await reload()
  // the last session's page may still send (Live's CC1) after the clear: start the wire after it drained
  await drain()
  await js(
    `window.__wire = { mod: [], other: [] }; sessionStorage.setItem('wire', JSON.stringify(window.__wire))`,
  )
  // turbo: a step drains in a few hundred ms
  await selectValue(q('nav.midi select.speed'), 'turbo')
  await selectValue(q('nav.midi select.out'), 'mod')
  // a fresh editor saves its state on the first change: a click makes one; then a SYNC
  await click(cellSel(0, 1))
  await click(q('a[title="Sync MIDI"]'))
  await sleep(100)
  await drain()

  const lines = []
  let fed = { mod: 0, other: 0 }
  // the module matches the editor only from a SYNC on, and until something reaches it no more
  let synced = true
  // a save the fuzz corrupted, not yet rewritten by an editor change
  let planted = false
  let prevBytes = null
  // '=': the state claimed last time, unchanged
  let claimed = '-'
  const claim = (h) => {
    if (h !== '-' && h === claimed) return '='
    claimed = h
    return h
  }
  let prevUi = await ui()
  let compares = 0
  let checkpoints = 0
  let actions = 0
  let away = 0
  const used = new Map()

  // ---- the actions: [weight, name, run]; run returns a label or null when it did nothing ----
  const A = [
    [
      14,
      'click cell',
      async () => {
        const sid = int(4),
          cid = int(6)
        const mod = pick([0, 0, 0, 2, 8, 10])
        return (
          (await click(cellSel(sid, cid), mod)) &&
          `click ${'ABCD'[sid]}${cid + 1} mod ${mod}`
        )
      },
    ],
    [
      4,
      'drag cells',
      async () => {
        const a = await center(cellSel(int(4), int(6)))
        const b = await center(cellSel(int(4), int(6)))
        if (!a || !b) return null
        const mod = pick([0, 2])
        await mouse('mouseMoved', a)
        await mouse('mousePressed', a)
        await mouse('mouseMoved', b, mod)
        await mouse('mouseReleased', b, mod)
        return `drag mod ${mod}`
      },
    ],
    [
      3,
      'dblclick scene',
      async () => {
        const sid = int(4),
          mod = pick([0, 2])
        return (
          (await dblclick(
            `document.querySelectorAll('.instruments > table.instruments-matrix td.scene button')[${sid}]`,
            mod,
          )) && `dblclick scene ${'ABCD'[sid]} mod ${mod}`
        )
      },
    ],
    [
      3,
      'dblclick voice',
      async () => {
        const cid = int(6),
          mod = pick([0, 2])
        return (
          (await dblclick(
            `document.querySelectorAll('.instruments-matrix button.voice')[${cid}]`,
            mod,
          )) && `dblclick voice ${cid + 1} mod ${mod}`
        )
      },
    ],
    [
      4,
      'click scene',
      async () => {
        const sid = int(4)
        return (
          (await click(
            `document.querySelectorAll('.instruments > table.instruments-matrix td.scene button')[${sid}]`,
          )) && `click scene ${'ABCD'[sid]}`
        )
      },
    ],
    [
      5,
      'Escape',
      async () => {
        await key('Escape')
        return 'Escape'
      },
    ],
    [
      3,
      'Ctrl+C',
      async () => {
        await key('c', 2)
        return 'Ctrl+C'
      },
    ],
    [
      3,
      'Ctrl+V',
      async () => {
        await key('v', 2)
        return 'Ctrl+V'
      },
    ],
    [
      3,
      'Ctrl+Z',
      async () => {
        await key('z', 2)
        return 'Ctrl+Z'
      },
    ],
    [
      2,
      'Ctrl+Shift+Z',
      async () => {
        await key('Z', 2 | 8)
        return 'Ctrl+Shift+Z'
      },
    ],
    [
      22,
      'slider',
      async () => {
        // a parameter first, then one of its sliders: each parameter as likely as any other
        const all = await js(
          `[...document.querySelectorAll('.slider')].map((d, i) => [d.querySelector('label').firstChild.textContent, i, Number(d.querySelector('input').min), Number(d.querySelector('input').max), Number(d.querySelector('input').value)])`,
        )
        if (!all.length) return null
        const names = [...new Set(all.map((x) => x[0]))]
        const name = pick(names)
        const mine = all.filter((x) => x[0] === name)
        const [label, i, lo, hi, cur] = pick(mine)
        const other = () => {
          const v = lo + int(hi - lo)
          return v >= cur ? v + 1 : v
        }
        // a drag: a few values in a row, as a pointer would produce
        const vals = rnd() < 0.3 ? [other(), other(), other()] : [other()]
        for (const x of vals)
          await js(
            `(() => { const s = document.querySelectorAll('.slider input[type=range]')[${i}]; s.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, button: 0 })); Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(s, '${x}'); s.dispatchEvent(new Event('input', { bubbles: true })); s.dispatchEvent(new PointerEvent('pointerup', { bubbles: true, button: 0 })) })()`,
          )
        return `slider ${label}#${i} = ${vals.join('>')}`
      },
    ],
    [
      2,
      'press mixed slider',
      async () => {
        const i = await js(
          `[...document.querySelectorAll('.slider.mixed input[type=range]')].length`,
        )
        if (!i) return null
        const k = int(i)
        const ok = await click(
          `document.querySelectorAll('.slider.mixed input[type=range]')[${k}]`,
        )
        return ok && `press mixed slider ${k}`
      },
    ],
    [
      5,
      'algorithm',
      async () => {
        const al = int(8)
        return (
          (await click(`document.querySelector('.algo-picked')`)) &&
          (await click(
            `document.querySelectorAll('.algo-strip [role="option"]')[${al}]`,
          )) &&
          `algorithm ${al}`
        )
      },
    ],
    [
      4,
      'stereo',
      async () => {
        const k = int(12)
        return (
          (await click(
            `document.querySelectorAll('.instruments-matrix .stereo .out')[${k}]`,
          )) && `stereo out ${k}`
        )
      },
    ],
    [
      6,
      'setting dropdown',
      async () => {
        const n = await js(
          `document.querySelectorAll('.dropdown select').length`,
        )
        const i = int(n)
        const opts = await options(
          `document.querySelectorAll('.dropdown select')[${i}]`,
        )
        const v = pick(opts)
        const label = await js(
          `document.querySelectorAll('.dropdown')[${i}].querySelector('label').textContent`,
        )
        return (
          (await selectValue(
            `document.querySelectorAll('.dropdown select')[${i}]`,
            v,
          )) && `${label} = ${v}`
        )
      },
    ],
    [
      4,
      'play mode SEQ',
      async () =>
        (await selectValue(
          `[...document.querySelectorAll('.dropdown')].find((d) => d.querySelector('label').textContent === 'pm').querySelector('select')`,
          4,
        )) && 'pm = SEQ',
    ],
    [
      6,
      'sequence step',
      async () => {
        const n = await js(
          `document.querySelectorAll('.seq .seq-row:not(:first-child) .seq-cell:not(.seq-header)').length`,
        )
        if (!n) return null
        const i = int(n)
        return (
          (await click(
            `document.querySelectorAll('.seq .seq-row:not(:first-child) .seq-cell:not(.seq-header)')[${i}]`,
          )) && `seq cell ${i}`
        )
      },
    ],
    [
      2,
      'sequence length',
      async () => {
        const i = 1 + int(16)
        return (
          (await click(
            `document.querySelectorAll('.seq .seq-row:first-child .seq-cell')[${i}]`,
          )) && `seq steps ${i}`
        )
      },
    ],
    [
      1,
      'sequence clear',
      async () =>
        (await click(
          `document.querySelector('.subhead .x-button[title="Clear every step"]')`,
        )) && 'seq clear',
    ],
    [
      4,
      'bind toggle',
      async () => {
        const ax = int(3)
        return (
          (await click(
            `document.querySelectorAll('.bind-row a.bind')[${ax}]`,
          )) && `bind ${'XYZ'[ax]}`
        )
      },
    ],
    [
      1,
      'bind all',
      async () => {
        const ax = int(3)
        return (
          (await click(
            `document.querySelectorAll('.bind-row button.all')[${ax}]`,
          )) && `all ${'XYZ'[ax]}`
        )
      },
    ],
    [
      1,
      'unbind axis',
      async () => {
        const ax = int(3)
        return (
          (await click(
            `document.querySelectorAll('.bind-row .x-button')[${ax}]`,
          )) && `unbind ${'XYZ'[ax]}`
        )
      },
    ],
    [
      5,
      'click slider label (learn)',
      async () => {
        const n = await js(`document.querySelectorAll('.slider').length`)
        const i = int(n)
        return (
          (await click(
            `document.querySelectorAll('.slider')[${i}].querySelector('label')`,
          )) && `click slider ${i} label`
        )
      },
    ],
    [
      1,
      'operator reset',
      async () => {
        const k = int(4)
        return (
          (await click(`document.querySelectorAll('.op-reset')[${k}]`)) &&
          `reset op ${k}`
        )
      },
    ],
    [5, 'Live', async () => (await click(LIVE)) && 'Live toggle'],
    [
      3,
      'patch select',
      async () => {
        const opts = await options(q('nav.section-bar select'))
        return (
          (await selectValue(q('nav.section-bar select'), pick(opts))) &&
          'patch select'
        )
      },
    ],
    [
      2,
      'patch new/duplicate/rename/delete',
      async () => {
        if (!(await js(`!!document.querySelector('#patch-library')`)))
          return (
            (await click(
              `document.querySelector('nav.section-bar button[title=${JSON.stringify(TITLE.patchLibrary)}]')`,
            )) && 'patch library'
          )
        const which = pick(['new', 'duplicate', 'rename', 'delete', 'pick'])
        await window_answer(true, rnd() < 0.8 ? `P${int(5)}` : null)
        if (which === 'new')
          return (
            (await click(
              `document.querySelector('#patch-library > nav button[aria-label="new"]')`,
            )) && 'patch new'
          )
        const rows = `document.querySelectorAll('#patch-library nav.instrument-entry')`
        const n = await js(`${rows}.length`)
        if (!n) return null
        const row = `${rows}[${int(n)}]`
        if (which === 'pick')
          return (
            (await click(`${row}.querySelector('a')`)) && 'patch library pick'
          )
        const at = await center(`${row}.querySelector('a')`)
        if (!at) return null
        await mouse('mouseMoved', at)
        return (
          (await click(
            `${row}.querySelector('button[aria-label="${which}"]')`,
          )) && `patch ${which}`
        )
      },
    ],
    [
      2,
      'patch library close',
      async () =>
        (await click(`document.querySelector('#patch-library .x-button')`)) &&
        'patch library ×',
    ],
    [
      4,
      'instrument select',
      async () => {
        const sel = `document.querySelector('nav.section-bar select[aria-label="instrument"]')`
        const opts = (await options(sel)).filter(Boolean)
        await window_answer(rnd() < 0.7)
        return (await selectValue(sel, pick(opts))) && 'instrument select'
      },
    ],
    [
      4,
      'instrument action',
      async () => {
        const which = pick(['save', 'revert', 'rename', 'duplicate', 'new'])
        await window_answer(rnd() < 0.8, rnd() < 0.8 ? `I${int(5)}` : null)
        if (which === 'save' || which === 'revert')
          return (
            (await click(
              `document.querySelector('.panel.instrument button[title=${JSON.stringify(TITLE[which])}]')`,
            )) && `instrument ${which}`
          )
        // the rest is in the Library: new in its header, the others on the edited sound's row
        if (!(await js(`!!document.querySelector('#browser')`)))
          return (
            (await click(
              `document.querySelector('.panel.instrument button[title=${JSON.stringify(TITLE.browse)}]')`,
            )) && 'browse'
          )
        if (which === 'new')
          return (
            (await click(
              `document.querySelector('#browser > nav button[aria-label="new"]')`,
            )) && 'instrument new'
          )
        const row = `document.querySelector('#browser nav.instrument-entry.current')`
        const at = await center(`${row}?.querySelector('a')`)
        if (!at) return null
        await mouse('mouseMoved', at)
        return (
          (await click(
            `${row}.querySelector('button[aria-label="${which}"]')`,
          )) && `instrument ${which}`
        )
      },
    ],
    [
      3,
      'browser open',
      async () =>
        (await click(
          `document.querySelector('.panel.instrument button[title=${JSON.stringify(TITLE.browse)}]')`,
        )) && 'browse',
    ],
    [
      4,
      'browser pick',
      async () => {
        if (!(await js(`!!document.querySelector('#browser')`))) return null
        if (rnd() < 0.3)
          return (
            (await click(
              `document.querySelectorAll('#browser .browser-tabs a')[${int(3)}]`,
            )) && 'browser tab'
          )
        const ITEMS =
          '#browser .instrument-entry > a, #browser td.cell, #browser .instrument-entry button'
        const n = await js(
          `document.querySelectorAll(${JSON.stringify(ITEMS)}).length`,
        )
        if (!n) return null
        await window_answer(rnd() < 0.7, rnd() < 0.8 ? `B${int(5)}` : null)
        const i = int(n)
        const what = await js(
          `(() => { const e = document.querySelectorAll(${JSON.stringify(ITEMS)})[${i}]; return e.title || e.textContent })()`,
        )
        if (/share link|export/i.test(what)) return null
        return (
          (await click(
            `document.querySelectorAll(${JSON.stringify(ITEMS)})[${i}]`,
          )) && `browser item ${what.slice(0, 30)}`
        )
      },
    ],
    [
      3,
      'scene presets',
      async () => {
        if (!(await js(`!!document.querySelector('#browser')`)))
          return (
            (await click(
              `document.querySelector('nav.section-bar button[title=${JSON.stringify(TITLE.browse)}]')`,
            )) && 'browse for presets'
          )
        const SCENES = `document.querySelector('#browser [data-ui="kits"]')`
        if (!(await js(`!!${SCENES}`)))
          return (
            (await click(
              `document.querySelector('#browser .browser-tabs a[data-tab="kits"]')`,
            )) && 'browser Kits'
          )
        if (rnd() < 0.3)
          return (
            (await click(
              `document.querySelector('#browser button[aria-label="set seq one voice per step"]')`,
            )) && 'set seq one voice per step'
          )
        const n = await js(`${SCENES}.querySelectorAll('nav a').length`)
        if (!n) return null
        await window_answer(rnd() < 0.7, rnd() < 0.8 ? `P${int(5)}` : null)
        const i = int(n)
        const what = await js(
          `${SCENES}.querySelectorAll('nav a')[${i}].textContent`,
        )
        return (
          (await click(`${SCENES}.querySelectorAll('nav a')[${i}]`)) &&
          `preset ${what}`
        )
      },
    ],
    [
      2,
      'browser close',
      async () =>
        (await click(`document.querySelector('#browser .x-button')`)) &&
        'browser ×',
    ],
    [
      3,
      'drag sound',
      async () => {
        const from = [int(4), int(6)]
        const to = pick(['cell', 'scene', 'bar'])
        const dst =
          to === 'cell'
            ? cellSel(int(4), int(6))
            : to === 'scene'
              ? `document.querySelectorAll('.instruments-matrix td.scene')[${int(4)}]`
              : `document.querySelector('.panel.instrument nav.section-bar')`
        await window_answer(rnd() < 0.7)
        const ok = await js(
          `(() => { const g = ${cellSel(...from)}?.querySelector('.grip'); const d = ${dst}; if (!g || !d) return false; const dt = new DataTransfer(); g.dispatchEvent(new DragEvent('dragstart', { bubbles: true, dataTransfer: dt })); d.dispatchEvent(new DragEvent('dragenter', { bubbles: true, cancelable: true, dataTransfer: dt })); d.dispatchEvent(new DragEvent('dragover', { bubbles: true, cancelable: true, dataTransfer: dt })); d.dispatchEvent(new DragEvent('drop', { bubbles: true, cancelable: true, dataTransfer: dt })); g.dispatchEvent(new DragEvent('dragend', { bubbles: true, dataTransfer: dt })); return true })()`,
        )
        return ok && `drag ${'ABCD'[from[0]]}${from[1] + 1} to ${to}`
      },
    ],
    [
      3,
      'hold',
      async () => {
        const h = pick(['note', 'arpeggio'])
        return (
          (await click(
            `document.querySelector('button.hold[aria-label=${h}]')`,
          )) && `hold ${h}`
        )
      },
    ],
    [4, 'SYNC', async () => (await click(q('a[title="Sync MIDI"]'))) && 'SYNC'],
    [
      4,
      'VERIFY',
      async () =>
        (await click(q('a[title="Verify State Checksum"]'))) && 'VERIFY',
    ],
    [
      1,
      'SAVE STATE',
      async () =>
        (await click(q('a[title="Save state to EEPROM"]'))) && 'SAVE STATE',
    ],
    [
      2,
      'speed',
      async () => {
        const v = pick(['turbo', 'turbo', 'fast', 'normal'])
        return (
          (await selectValue(q('nav.midi select.speed'), v)) && `speed ${v}`
        )
      },
    ],
    [
      2,
      'MIDI Out',
      async () => {
        const v = pick(['mod', 'mod', 'other', ''])
        return (
          (await selectValue(q('nav.midi select.out'), v)) &&
          `out ${v || 'none'}`
        )
      },
    ],
    [
      2,
      'unplug',
      async () => {
        const id = pick(['mod', 'mod', 'other'])
        const on = !(await js(
          `JSON.parse(sessionStorage.getItem('plugged') || '{"mod":true,"other":true}')[${JSON.stringify(id)}]`,
        ))
        await js(`window.__plug(${JSON.stringify(id)}, ${on})`)
        return `${on ? 'plug' : 'unplug'} ${id}`
      },
    ],
    [
      2,
      'reload',
      async () => {
        await drain()
        await reload()
        return 'reload'
      },
    ],
    [
      1,
      'reload mid-queue',
      async () => {
        // an edit, then a reload before the queue drains: what the module missed is lost
        await click(q('a[title="Sync MIDI"]'))
        await sleep(int(30))
        await reload()
        return 'SYNC then reload mid-queue'
      },
    ],
    [
      2,
      'tab',
      async () => {
        const t = pick(['System', 'Manual', 'Editor', 'Editor'])
        const tab = `[...document.querySelectorAll('.app-header a[data-view]')].find((a) => a.textContent.trim() === ${JSON.stringify(t)})`
        await js(watchClick(tab))
        const ok = await click(tab)
        return ok && `tab ${t}${(await js(CLICK_HIT)) ? '' : ' (click missed)'}`
      },
    ],
    [
      1,
      'corrupt saved state',
      async () => {
        // what a crash mid-write, an older editor or a hand edit can leave behind
        const how = pick([
          'truncate',
          'not json',
          'null patches',
          'wrong version',
          'empty',
        ])
        await drain()
        await js(
          `(() => { const k = ${JSON.stringify(STORAGE_KEY.lastState)}; const raw = localStorage.getItem(k) || '{}'; const v = ${JSON.stringify(how)}; let out = raw; if (v === 'truncate') out = raw.slice(0, Math.floor(raw.length / 2)); if (v === 'not json') out = 'x' + raw; if (v === 'null patches') { const o = JSON.parse(raw); o.patches = null; out = JSON.stringify(o) } if (v === 'wrong version') { const o = JSON.parse(raw); o.version = 1; out = JSON.stringify(o) } if (v === 'empty') out = ''; localStorage.setItem(k, out) })()`,
        )
        await reload()
        // a fresh editor saves on its first change: open and close the library to make one
        await click(
          `document.querySelector('.panel.instrument button[title=${JSON.stringify(TITLE.browse)}]')`,
        )
        await click(`document.querySelector('#browser .x-button')`)
        planted = true
        return `corrupt saved state (${how}), reload`
      },
    ],
    [
      1,
      'rescue notice',
      async () =>
        (await click(
          `[...document.querySelectorAll('.rescue-notice button')].find((b) => b.textContent.trim() === 'Dismiss')`,
        )) && 'rescue dismiss',
    ],
    [
      2,
      'browser category',
      async () => {
        const sel = `document.querySelector('#browser nav select')`
        const opts = await options(sel)
        return (
          opts.length > 0 &&
          (await selectValue(sel, pick(opts))) &&
          'browser category'
        )
      },
    ],
    [
      1,
      'calibrate rests',
      async () => {
        const box = `document.querySelector('details.flasher input[type=checkbox]')`
        if (!(await js(`!!${box} && ${box}.offsetParent !== null`))) return null
        await js(`${box}.click()`)
        const b = `[...document.querySelectorAll('details.flasher button.primary')].find((b) => b.textContent.trim() === 'Calibrate rests')`
        return (await click(b)) && 'calibrate rests'
      },
    ],
    [
      1,
      'System sections',
      async () => {
        const n = await js(
          `document.querySelectorAll('details.flasher > summary').length`,
        )
        if (!n) return null
        const i = int(n)
        return (
          (await click(
            `document.querySelectorAll('details.flasher > summary')[${i}]`,
          )) && `System section ${i}`
        )
      },
    ],
    [
      3,
      'rapid',
      async () => {
        // the same control many times, no pause: a double-click, a held key
        const what = pick(['Live', 'stereo', 'seq', 'algorithm'])
        const n = 2 + int(7)
        for (let i = 0; i < n; i++) {
          if (what === 'Live') await js(`${LIVE}.click()`)
          else if (what === 'stereo')
            await js(
              `document.querySelectorAll('.instruments-matrix .stereo .out')[3]?.click()`,
            )
          else if (what === 'seq')
            await js(
              `document.querySelectorAll('.seq .seq-row:not(:first-child) .seq-cell:not(.seq-header)')[5]?.click()`,
            )
          else
            await js(
              `document.querySelectorAll('.algo-strip [role="option"]')[${i % 8}]?.click()`,
            )
        }
        return `rapid ${what} x${n}`
      },
    ],
  ]
  // the page-side answers the next prompt/confirm get
  async function window_answer(confirm, prompt) {
    await js(
      `window.__answer = { confirm: ${!!confirm}, prompt: ${prompt === undefined ? 'undefined' : JSON.stringify(prompt)} }`,
    )
  }
  const total = A.reduce((n, a) => n + a[0], 0)
  const choose = () => {
    let r = rnd() * total
    for (const a of A) {
      r -= a[0]
      if (r < 0) return a
    }
    return A[A.length - 1]
  }

  const deadline = Date.now() + SECONDS * 1000
  for (let step = 1; step <= STEPS && Date.now() < deadline; step++) {
    // a module away for a few steps comes back: the rest of the session needs it
    let [, name, run] = choose()
    if (away > 3) {
      away = 0
      name = 'back'
      run = async () => {
        if (!prevUi.modPlugged) await js(`window.__plug('mod', true)`)
        await sleep(50)
        if ((await ui()).out !== 'mod')
          await selectValue(q('nav.midi select.out'), 'mod')
        if (rnd() < 0.95) {
          await drain()
          if (await click(q('a[title="Sync MIDI"]')))
            return 'plug mod, pick it, SYNC'
        }
        return 'plug mod, pick it'
      }
    }
    // a burst: several actions with no wait between, so edits, SYNCs and unplugs meet in the queue
    if (name !== 'back' && rnd() < 0.3) {
      const first = [name, run]
      const n = 2 + int(4)
      name = 'burst'
      run = async () => {
        const done = []
        for (let k = 0; k < n; k++) {
          const [, nm, r] = k === 0 ? [0, ...first] : choose()
          if (/reload|tab/.test(nm)) continue
          const l = await r()
          if (l) done.push(l)
          await sleep(int(40))
        }
        return done.length > 1 ? done.join(' + ') : done[0]
      }
    }
    const before = prevUi
    const errsBefore = pageErrors.length
    const consBefore = consoleErrors.length
    await js('window.__dialogs = []')
    let label
    try {
      label = await run()
    } catch (e) {
      fail(step, name, `the action threw: ${e.message}`)
      label = name
    }
    if (!label) continue
    actions++
    used.set(name, (used.get(name) ?? 0) + 1)
    await drain()
    const after = await ui()

    // page and console
    for (const e of pageErrors.slice(errsBefore))
      fail(step, label, `page error: ${e}`)
    // a corrupted save is reported on the console by design
    for (const e of consoleErrors.slice(consBefore))
      if (
        !/Failed to load resource|favicon|fonts\.g/.test(e) &&
        !(planted && /saved state not loaded/.test(e))
      )
        fail(step, label, `console ${e}`)

    // the saved state reads, and the selection is inside the grid
    const raw = await savedState()
    let st
    try {
      st = JSON.parse(raw)
      // a planted null-patches save parses: without this the checks below throw and lose the run
      if (!st?.patches || typeof st.patches !== 'object') throw new Error()
      planted = false
    } catch {
      // a corrupted save stays until the editor's first change; the rescue notice covers it
      if (!planted)
        fail(step, label, 'the saved state does not parse or holds no patches')
      synced = false
      continue
    }
    const sel = st.selection
    if (!Array.isArray(sel) || sel.length === 0)
      fail(step, label, 'empty selection')
    const keys = new Set()
    for (const s of sel ?? []) {
      if (!(s.sid >= 0 && s.sid < 4 && s.cid >= 0 && s.cid < 6))
        fail(step, label, `selection holds ${JSON.stringify(s)}`)
      const k = `${s.sid}:${s.cid}`
      if (keys.has(k)) fail(step, label, `selection holds ${k} twice`)
      keys.add(k)
    }
    if (after.tab === 'Editor' && after.selected !== keys.size)
      fail(step, label, `${after.selected} cells lit, ${keys.size} selected`)
    if (!st.patches[st.pid]) fail(step, label, `pid ${st.pid} names no patch`)
    for (const p of Object.values(st.patches))
      for (const sc of p.scenes)
        for (const ch of sc.channels)
          if (!st.library[ch.origin])
            fail(
              step,
              label,
              `a cell's origin ${ch.origin} is not in the library`,
            )
    if (after.lit.length > 1)
      fail(step, label, `${after.lit.length} scene letters lit`)

    // the wire: whole CCs, on channels and numbers the protocol has
    const wire = await js('window.__wire')
    const fresh = {
      mod: wire.mod.slice(fed.mod),
      other: wire.other.slice(fed.other),
    }
    fed = { mod: wire.mod.length, other: wire.other.length }
    const msgs = []
    for (const id of ['mod', 'other']) {
      const b = fresh[id]
      if (b.length % 3)
        fail(step, label, `${id}: ${b.length} bytes, not whole CCs`)
      for (let i = 0; i + 2 < b.length; i += 3) {
        const [s, n, v] = [b[i], b[i + 1], b[i + 2]]
        msgs.push({ id, ch: s & 15, n, v })
        if ((s & 0xf0) !== 0xb0 || n > 127 || v > 127)
          fail(step, label, `${id}: not a CC: ${hex([s, n, v])}`)
        const ch = s & 15
        if (ch === COMMANDS_CHANNEL && !ALLOWED_COMMANDS.has(n))
          fail(step, label, `command CC ${n} is not a command`)
        if (ch === SETTINGS_CHANNEL && !SETTING_CCS.has(n))
          fail(step, label, `settings channel CC ${n} is no setting`)
        // 13 and 14 carry no parameter: only Live's CC1, when the module listens there
        if ((ch === 12 || ch === 13) && n !== MOD_W_CC)
          fail(
            step,
            label,
            `CC ${n} on channel ${ch + 1}, which carries no parameter`,
          )
        if (n === MOD_W_CC && ch < SETTINGS_CHANNEL && !SCENE_W_CC.includes(v))
          fail(step, label, `CC1 ${v} is no scene's W`)
      }
    }
    // Live: CC1 only while Live is on; a release exactly once when it goes off
    const follows = msgs.filter(
      (m) => m.n === MOD_W_CC && m.ch < SETTINGS_CHANNEL,
    )
    const releases = msgs.filter(
      (m) => m.ch === COMMANDS_CHANNEL && m.n === MidiCommands.RELEASE_W,
    )
    const toggled = /Live|reload/.test(label)
    if (!before.live && !after.live && !toggled) {
      if (follows.length)
        fail(step, label, `${follows.length} CC1 with Live off`)
      if (releases.length && !/plug|out/.test(label))
        fail(step, label, `${releases.length} RELEASE_W with Live off`)
    }
    if (
      label === 'Live toggle' &&
      before.live &&
      !after.live &&
      before.out === 'mod' &&
      before.modPlugged
    )
      if (releases.length !== 1)
        fail(step, label, `Live off sent ${releases.length} RELEASE_W, not one`)
    if (
      after.live &&
      !after.liveDisabled &&
      after.tab === 'Editor' &&
      after.lit.length !== 1 &&
      after.out
    )
      fail(step, label, 'Live on with a MIDI Out and no scene lit')

    // Escape: the top popup only
    if (label === 'Escape') {
      const open = (u) =>
        (u.browser ? (u.browserType === 'patch' ? 2 : 1) : 0) +
        (u.patchLibrary ? 1 : 0) +
        u.card
      if (
        open(before) > 0 &&
        open(after) !== open(before) - 1 &&
        !before.holding
      )
        fail(
          step,
          label,
          `Escape went from ${open(before)} popups to ${open(after)}`,
        )
      if (open(before) > 0 && after.selected !== before.selected)
        fail(
          step,
          label,
          `Escape closed a popup and also changed the selection, ${before.selected} cells to ${after.selected}`,
        )
      if (
        open(before) === 0 &&
        !before.holding &&
        before.selected > 1 &&
        after.selected !== 1
      )
        fail(
          step,
          label,
          `Escape with no popup left ${after.selected} cells selected, not one`,
        )
    }

    // the reload keeps the state
    if (/reload/.test(label) && !/corrupt/.test(label) && prevRaw !== null) {
      const a = JSON.parse(prevRaw)
      const b = st
      if (
        JSON.stringify(a.patches) !== JSON.stringify(b.patches) ||
        JSON.stringify(a.settings) !== JSON.stringify(b.settings) ||
        JSON.stringify(a.bindings) !== JSON.stringify(b.bindings) ||
        a.pid !== b.pid
      )
        fail(step, label, 'a reload changed the saved state')
    }

    // ---- the module's side: which state it must hold ----
    const bytes = moduleStateBytes(st)
    const modUp = after.out === 'mod' && after.modPlugged
    const changed = prevBytes && hex(prevBytes) !== hex(bytes)
    const parts = label.split(' + ')
    const wasSynced = synced && prevModUp
    const lastChunk = msgs.some(
      (m) =>
        m.id === 'mod' &&
        m.ch === COMMANDS_CHANNEL &&
        m.n === MidiCommands.SEND_CRC32_CHUNK &&
        m.v >> 4 === 7,
    )
    const lossy =
      /corrupt/.test(label) ||
      label === 'SYNC then reload mid-queue' ||
      (parts.length > 1 && parts.some((p) => /plug|^out |mid-queue/.test(p)))
    if (lossy) synced = false
    else if (changed && (!modUp || !prevModUp)) synced = false
    // synced again only by a SYNC, the step's last action, whose last CRC chunk reached the module
    const resynced = /SYNC$/.test(parts.at(-1)) && modUp && lastChunk
    if (resynced) synced = true
    prevBytes = bytes
    // g: every compare in the step green; l: the last one (a SYNC that ends an unsynced step)
    const crc =
      !lastChunk || !modUp
        ? '-'
        : wasSynced && synced && !lossy
          ? 'g'
          : resynced
            ? 'l'
            : '-'
    if (crc !== '-') compares++
    // Live plays on the receive channel the editor holds: claimed only while the module holds it too
    const scene =
      synced && modUp && after.live && after.lit.length === 1
        ? 'ABCD'[after.lit[0]]
        : '-'
    const hold = synced && modUp ? (after.live ? '1' : '0') : '-'
    if (fresh.mod.length) lines.push(`B ${hex(fresh.mod)}`)
    if (TRACE)
      console.log(
        `  ${step} ${label}: out ${after.out || '-'}${after.modPlugged ? '' : ' (mod unplugged)'} live ${after.live} lit ${after.lit} synced ${synced} mod +${fresh.mod.length}B`,
      )
    lines.push(
      `K ${scene} ${hold} ${crc} ${claim(synced && modUp ? hex(bytes) : '-')} ${step} ${label}`,
    )
    checkpoints++
    prevUi = after
    prevModUp = modUp
    away = modUp ? 0 : away + 1
    prevRaw = raw
  }
  return {
    failures,
    lines,
    compares,
    checkpoints,
    actions,
    used,
    names: A.map((a) => a[1]),
  }
}
let prevRaw = null
let prevModUp = true

const all = {
  failures: [],
  actions: 0,
  checkpoints: 0,
  compares: 0,
  used: new Map(),
  names: [],
}
const streams = []
for (let r = 0; r < RUNS; r++) {
  const seed = SEED + r
  prevRaw = null
  const s = await session(seed)
  all.failures.push(...s.failures)
  all.names = s.names
  all.actions += s.actions
  all.checkpoints += s.checkpoints
  all.compares += s.compares
  for (const [k, v] of s.used) all.used.set(k, (all.used.get(k) ?? 0) + v)
  const nBytes = s.lines
    .filter((l) => l.startsWith('B '))
    .reduce((n, l) => n + (l.length - 2) / 2, 0)
  streams.push(
    `# fuzz-editor seed ${seed}: ${nBytes} bytes, ${s.checkpoints} checkpoints\n# regenerate: node --experimental-transform-types scripts/fuzz-editor.mjs --seed ${seed} --steps ${STEPS} --stream <file> (cv2612_editor repo)\n${s.lines.join('\n')}\n`,
  )
  console.log(
    `seed ${seed}: ${s.actions} actions, ${s.checkpoints} checkpoints, ${s.compares} VERIFY/SYNC compares, ${nBytes} bytes, ${s.failures.length} failures`,
  )
}
const files = streams.map((t, i) => {
  const f = STREAM
    ? RUNS === 1
      ? STREAM
      : STREAM.replace(/(\.stream)?$/, `-${SEED + i}.stream`)
    : FW
      ? join(work, `fuzz-${SEED + i}.stream`)
      : null
  if (f) writeFileSync(f, t)
  return f
})
if (FW)
  for (const f of files) {
    try {
      execFileSync('bash', [join(FW, 'test/run.sh'), 'editor_replay'], {
        env: { ...process.env, REPLAY_STREAM: f, TESTS_ONLY: '1' },
        encoding: 'utf8',
        stdio: ['ignore', 'pipe', 'pipe'],
      })
      console.log(`firmware replay of ${f}: green`)
    } catch (e) {
      const kept = join(process.env.TMPDIR ?? tmpdir(), basename(f))
      if (!STREAM) copyFileSync(f, kept)
      const lines = String(e.stdout)
        .split('\n')
        .filter((l) => /FAIL|module |differ|sessions|RESULT/.test(l))
      const more =
        lines.length > 30 ? `\n... ${lines.length - 30} more lines` : ''
      all.failures.push(
        `firmware replay of ${STREAM ? f : kept}:\n${lines.slice(0, 30).join('\n')}${more}`,
      )
    }
  }
const never = all.names.filter((n) => !all.used.has(n))
console.log(`leave-page prompts accepted: ${leavePrompts}`)
console.log(
  `actions used: ${[...all.used].map(([k, v]) => `${k} ${v}`).join(', ')}`,
)
if (never.length)
  console.log(
    `never ran (no target on screen or not drawn): ${never.join(', ')}`,
  )
for (const f of all.failures.slice(0, 60)) console.error(`FAIL ${f}`)
if (all.failures.length > 60)
  console.error(`... and ${all.failures.length - 60} more`)
ws.close()
assert.ok(all.actions > 0, 'no action ran: the page never came up')
process.exit(all.failures.length ? 1 : 0)
