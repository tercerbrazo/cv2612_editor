// Controller In on «Computer Keyboard»: the letters play the edited instrument in the editor view, with
// the focus on a picker, a slider or nothing; not in a text field, in another view or under a dialog.
import assert from 'node:assert/strict'
import { TITLE } from '../src/section-actions.ts'
import { sleep, startBrowser, until } from './browser-harness.mjs'

const b = await startBrowser({
  port: Number(process.env.BROWSER_TEST_PORT) || 4623,
})
const { js, cdp } = b
// a browser with no MIDI at all, and a log of the notes the chip is told to start and end
await cdp('Page.addScriptToEvaluateOnNewDocument', {
  source: `(() => {
    navigator.requestMIDIAccess = async () => { throw new DOMException('none', 'NotAllowedError') }
    window.__keyed = []
    window.__heard = null // the last LFO register and outputs sent
    const post = MessagePort.prototype.postMessage
    MessagePort.prototype.postMessage = function (m, ...r) {
      if (m?.pan) window.__heard = [m.scene.writes.find(([p, reg]) => p === 0 && reg === 0x22)[2], ...m.pan]
      for (const [, reg, v] of m?.live ?? [])
        if (reg === 0x28) window.__keyed.push((v & 0xf0) !== 0 ? { ch: v & 7, al: m.scene.writes.find(([p, r]) => p === 0 && r === 0xb0)[2] & 7 } : { off: v & 7 })
      return post.call(this, m, ...r)
    }
  })()`,
})
const load = async () => {
  await cdp('Page.navigate', { url: `${b.origin}/` })
  await until(
    'the editor',
    () =>
      js(
        `(!!document.querySelector('select.in') && !document.querySelector('.tab-notice')) || null`,
      ),
    30000,
  )
}
const key = (type, k, code) =>
  cdp('Input.dispatchKeyEvent', {
    type,
    key: k,
    code,
    text: type === 'keyDown' ? k : undefined,
  })
const ons = () => js(`window.__keyed.filter((k) => 'ch' in k)`)
// presses A: the algorithm its note plays with, or null when it starts none
const tap = async () => {
  await js('window.__keyed.length = 0')
  await key('keyDown', 'a', 'KeyA')
  const end = Date.now() + 1500
  let on = []
  while (!on.length && Date.now() < end) {
    await sleep(50)
    on = await ons()
  }
  await key('keyUp', 'a', 'KeyA')
  await sleep(50)
  if (!on.length) return null
  assert.ok(
    await js(`window.__keyed.at(-1).off === ${on[0].ch}`),
    'letting go ends the note',
  )
  return on[0].al
}
const IN = `document.querySelector('select.in')`
const PICKER = `document.querySelector('.modulation .dropdown select')`
const shown = () => js(`${IN}.selectedOptions[0].textContent`)
const choose = (v) =>
  js(
    `(() => { const s = ${IN}; s.focus(); Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, 'value').set.call(s, ${JSON.stringify(v)}); s.dispatchEvent(new Event('change', { bubbles: true })) })()`,
  )

await load()
await js('document.activeElement.blur()')
assert.equal(await tap(), null, 'no controller: the letters play nothing')
await choose('computer-keys')
await until('the keyboard chosen', async () =>
  (await shown()) === 'Computer Keyboard' ? true : null,
)
const al = await js(
  `+document.querySelector('.algo-picked').textContent.match(/\\d/)?.[0]`,
)
assert.equal(await tap(), al, 'the edited instrument, the focus on its picker')
assert.equal(await shown(), 'Computer Keyboard', 'A did not pick by letter')

const name = await js(`${PICKER}.value`)
await js(`${PICKER}.focus()`)
assert.equal(await tap(), al, 'on a picker of the settings')
assert.equal(await js(`${PICKER}.value`), name, 'which keeps its pick')
await js(`document.querySelector('.channel .operator input').focus()`)
assert.equal(await tap(), al, 'on a slider')

// with its scene's LFO and on its voice's outputs, and so does the library's piano
const heard = () => js('window.__heard')
assert.deepEqual(await heard(), [0, 1, 1], 'the LFO off, both outputs')
await js(
  `(() => { const r = document.querySelector('.channel-strip input[type=range]'); Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(r, '5'); r.dispatchEvent(new Event('input', { bubbles: true })) })()`,
)
const OUTS = `document.querySelector('.stereo')`
const EARS = [
  ['muted', [13, 0, 0]],
  ['OUT 1, left', [13, 1, 0]],
  ['OUT 2, right', [13, 0, 1]],
]
for (const [what, want] of EARS) {
  await js(`${OUTS}.click()`)
  await tap()
  assert.deepEqual(await heard(), want, what)
}
// what the worklet makes of it: each ear's peak, and how much a slow LFO moves the level
const ears = await js(`(async () => {
  const Y = await import('/manual-doc/ym2612.js')
  const module = await WebAssembly.compile(await (await fetch('/manual-doc/opn2.wasm')).arrayBuffer())
  const op = (tl) => ({ ar: 31, d1: 0, sl: 0, d2: 0, rr: 8, tl, mul: 1, rs: 0, am: 1, det: 3 })
  const inst = { al: 7, fb: 0, ams: 3, fms: 0, operators: [op(8), op(127), op(127), op(127)] }
  const p = Y.ymPitch(440)
  const render = async (pan, lfo) => {
    const ctx = new OfflineAudioContext(2, 24000, 48000)
    await ctx.audioWorklet.addModule('/manual-doc/chip-worklet.js')
    const node = new AudioWorkletNode(ctx, 'chip', { outputChannelCount: [2], processorOptions: { module } })
    node.connect(ctx.destination)
    const scene = { writes: [Y.lfoWrite(lfo), ...Y.channelWrites(inst, 0), ...Y.pitchWrites(0, p.fnum, p.block), Y.keyWrite(0, true)] }
    ctx.suspend(0.01).then(() => { node.port.postMessage({ scene, gain: 1, ...(pan && { pan }), retrigger: true }); ctx.resume() })
    const out = await ctx.startRendering()
    return [0, 1].map((c) => {
      const x = out.getChannelData(c).subarray(9600)
      const peaks = Array.from({ length: 30 }, (_, k) => x.subarray(k * 480, (k + 1) * 480).reduce((a, v) => Math.max(a, Math.abs(v)), 0))
      return { peak: Math.max(...peaks), swing: Math.max(...peaks) / (Math.min(...peaks) || 1e-9) }
    })
  }
  return { plain: await render(null, 0), left: await render([1, 0], 0), right: await render([0, 1], 0), lfo: await render(null, 3) }
})()`)
const loud = ears.plain[0].peak
assert.ok(loud > 0.05, `the plain render peaks at ${loud}`)
const near = (a, want) =>
  assert.ok(Math.abs(a - want) < loud * 0.01, `peak ${a}, not ${want}`)
for (const [render, l, r] of [
  ['plain', loud, loud],
  ['left', loud, 0],
  ['right', 0, loud],
]) {
  near(ears[render][0].peak, l)
  near(ears[render][1].peak, r)
}
assert.ok(
  ears.plain[0].swing < 1.1 && ears.lfo[0].swing > 2,
  `level swing ${ears.plain[0].swing} without the LFO, ${ears.lfo[0].swing} with it`,
)

// Z and X move the octave, the same one the library's piano shows
await key('keyDown', 'x', 'KeyX')
await key('keyUp', 'x', 'KeyX')

// under a library its own piano plays, once per key; with no piano there, nothing does
await js(`document.querySelector('button[title="${TITLE.browse}"]').click()`)
await until('the library', () =>
  js(`!!document.querySelector('#browser .piano') || null`),
)
assert.equal(
  await js(`document.querySelector('.piano-octave span').textContent`),
  'C5',
  'X in the editor: an octave up',
)
assert.equal(await tap(), al, 'the library plays the picked one')
assert.deepEqual(await heard(), [13, 0, 1], 'as the selected cell would')
assert.equal((await ons()).length, 1, 'one note for one key')
await js(`document.querySelector('#browser [data-tab=kits]').click()`)
assert.equal(await tap(), null, 'nothing plays over the kits')
await js(`document.querySelector('#browser button[title="Close"]').click()`)

const view = (v) =>
  js(`document.querySelector('.app-header a[data-view=${v}]').click()`)
await view('system')
assert.equal(await tap(), null, 'nothing plays on System')
await view('editor')
// a note held while the view changes still ends
await js('window.__keyed.length = 0')
await key('keyDown', 'a', 'KeyA')
await until('the note', async () => ((await ons()).length ? true : null))
await view('system')
await key('keyUp', 'a', 'KeyA')
await until('its end', () =>
  js(
    `window.__keyed.some((k) => 'off' in k && window.__keyed.at(-1) === k) || null`,
  ),
)
await view('editor')

await load()
await until('the choice kept over a reload', async () =>
  (await shown()).startsWith('Computer Keyboard') ? true : null,
)
await choose('')
await until('no controller again', async () =>
  (await shown()) === 'No controller' ? true : null,
)
assert.equal(await tap(), null, 'off again')

assert.deepEqual(b.exceptions, [], `page errors: ${b.exceptions.join(' | ')}`)
console.log(
  'ok - computer keys: play the edited instrument, with its scene LFO and on its outputs, from any control of the editor, with no MIDI; silent elsewhere; kept over a reload',
)
await b.close()
process.exit(0)
