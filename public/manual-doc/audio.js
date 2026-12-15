import { makeChip, momentaryMax, renderSound, YM_SAMPLE_RATE } from './ym2612.js'

// Every lab sounds through here: one AudioContext, one chip worklet per sounding lab, levelled to TARGET_LUFS.
// A lab is { scene(), measure?(), loudKey?(), btn?, idle?, onStart?(), onSilence?() }; scene = { writes, at?, loop?, seconds? }.
export const TARGET_LUFS = -15
export const MAX_GAIN_DB = 6 // a quiet sound is raised at most this much, so a silent one stays silent
// a keyed carrier at TL 127 still leaks about -49 LUFS through the emulated DAC (ym3438.c:986): below this, no gain at all
export const FLOOR_LUFS = -40
const HOLD_S = 0.8 // a held sound is measured over this long: two momentary windows
const MEASURE_IDLE_MS = 250 // a control that keeps moving keeps its level until it rests this long

const WASM = new URL('./opn2.wasm', import.meta.url)
const WORKLET = new URL('./chip-worklet.js', import.meta.url)
const wasmModule = fetch(WASM)
  .then((r) => (r.ok ? r.arrayBuffer() : Promise.reject(new Error(`opn2.wasm: HTTP ${r.status}`))))
  .then((b) => WebAssembly.compile(b))
// a chip on the page itself, for the drawings and the level of each sound: the same emulator the worklet runs
const chip = makeChip(new WebAssembly.Instance(await wasmModule).exports)

let audioCtx = null, workletLoaded = null
const NODES = new Map() // lab -> its AudioWorkletNode; only this file can post to one
const LABS = new Map() // id -> lab, for the browser test
const LEVELS = new Map() // loudness key -> LUFS
const GAIN = new Map() // lab -> gain last sent
const pendingMeasure = new Map()

const register = (id, lab) => (LABS.set(id, lab), lab)
const isSounding = (lab) => NODES.has(lab)
const renderScene = (scene, seconds) => renderSound(chip, scene, seconds)
// n samples from atS on, without the DAC's DC offset (the module's output is AC-coupled)
function snapshot(scene, atS, n) {
  const x = renderScene(scene, atS + n / YM_SAMPLE_RATE).subarray(-n)
  let m = 0
  for (const v of x) m += v / n
  return x.map((v) => v - m)
}

const measureLength = (s) => s.seconds ?? s.loop ?? HOLD_S
const loudKey = (lab) => lab.loudKey?.() ?? JSON.stringify(lab.measure?.() ?? lab.scene())
function level(lab) {
  const key = loudKey(lab)
  if (!LEVELS.has(key)) {
    const scenes = lab.measure?.() ?? [lab.scene()]
    LEVELS.set(key, Math.max(...scenes.map((s) => momentaryMax(renderScene(s, measureLength(s)), YM_SAMPLE_RATE))))
  }
  return LEVELS.get(key)
}
const gainFor = (lufs) => (lufs < FLOOR_LUFS ? 1 : Math.min(10 ** (MAX_GAIN_DB / 20), 10 ** ((TARGET_LUFS - lufs) / 20)))
// what the lab's node is sent: its scene and the gain that levels it
const messageFor = (lab) => ({ scene: lab.scene(), gain: gainFor(level(lab)) })

function post(lab, m) {
  if (m.gain !== undefined) GAIN.set(lab, m.gain)
  NODES.get(lab)?.port.postMessage(m)
}
// the lab's current scene, to its node if it sounds; an unmeasured state is measured once the controls rest
function update(lab, retrigger = false) {
  if (!isSounding(lab)) return
  if (LEVELS.has(loudKey(lab)) || retrigger) return post(lab, { ...messageFor(lab), retrigger })
  post(lab, { scene: lab.scene(), gain: GAIN.get(lab) })
  const key = loudKey(lab), pending = pendingMeasure.get(lab)
  if (pending?.key === key) return
  clearTimeout(pending?.timer)
  pendingMeasure.set(lab, { key, timer: setTimeout(() => isSounding(lab) && post(lab, { gain: gainFor(level(lab)) }), MEASURE_IDLE_MS) })
}
// writes that land now, outside the scene: the voices lab's keys
const live = (lab, writes) => post(lab, { live: writes, gain: GAIN.get(lab) })

// every lab that can sound; starting one silences the rest
function stop(lab) {
  NODES.get(lab)?.disconnect()
  NODES.delete(lab)
  clearTimeout(pendingMeasure.get(lab)?.timer)
  pendingMeasure.delete(lab)
  lab.onSilence?.()
  if (lab.btn) { lab.btn.setAttribute('aria-pressed', 'false'); lab.btn.textContent = lab.idle || '▶ Escuchar' }
}
const silenceOthers = (except) => { for (const l of [...NODES.keys()]) if (l !== except) stop(l) }

async function start(lab) {
  const ctx = await chipContext()
  silenceOthers(lab)
  if (isSounding(lab)) return update(lab, true)
  const node = new AudioWorkletNode(ctx, 'chip', { outputChannelCount: [2], processorOptions: { module: await wasmModule } })
  node.connect(ctx.destination)
  NODES.set(lab, node)
  post(lab, { ...messageFor(lab), retrigger: true })
  lab.onStart?.()
}
async function toggleSound(btn, lab) {
  lab.btn = btn
  try {
    if (isSounding(lab)) return stop(lab)
    await start(lab)
    btn.setAttribute('aria-pressed', 'true'); btn.textContent = '■ Parar'
  } catch (e) { btn.textContent = 'Este navegador no deja reproducir audio acá'; throw e }
}
// one more note, from the start
async function play(lab) {
  try { await start(lab) } catch (e) { if (lab.btn) lab.btn.textContent = 'Este navegador no deja reproducir audio acá'; throw e }
}

// the chip worklet loads on the shared context whichever lab opens it, so a lab that sounds first cannot leave it out
async function chipContext() {
  audioCtx ??= new AudioContext()
  await (workletLoaded ??= audioCtx.audioWorklet.addModule(WORKLET))
  if (audioCtx.state === 'suspended') await audioCtx.resume()
  return audioCtx
}

export { chip, chipContext, isSounding, LABS, live, messageFor, play, register, renderScene, silenceOthers, snapshot, stop, toggleSound, update, wasmModule, WORKLET }
