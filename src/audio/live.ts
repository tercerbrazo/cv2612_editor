import wasmUrl from './opn2.wasm?url'
import type { renderPreview } from './opn2Core'
import {
  channelWrites,
  keyWrite,
  levelGain,
  makeChip,
  midiToHz,
  momentaryMax,
  pitchWrites,
  renderSound,
  YM_SAMPLE_RATE,
  ymPitch,
} from './ym2612.js'

type Inst = Parameters<typeof renderPreview>[1]

// the tutorial's chip worklet: the same emulator as the preview, but running while keys are held
const WORKLET = '/manual-doc/chip-worklet.js'
const VOICES = 6 // the chip's six channels, all with the edited instrument
const LEVEL_NOTE = 60
const LEVEL_S = 0.8

let wasm: Promise<WebAssembly.Module> | null = null
let ctx: AudioContext | null = null
let node: Promise<AudioWorkletNode> | null = null
const held = new Map<number, number>() // MIDI note -> chip channel
let nextVoice = 0
let gain = 1
let levelled = ''

const module = () =>
  (wasm ??= fetch(wasmUrl)
    .then((r) =>
      r.ok
        ? r.arrayBuffer()
        : Promise.reject(new Error(`opn2.wasm: HTTP ${r.status}`)),
    )
    .then((b) => WebAssembly.compile(b))
    .catch((e) => {
      wasm = null
      throw e
    }))

// MIDI is not a user gesture: a context made from a note may start suspended, so resuming
// never blocks and is retried on the page's next click or key
const wake = () => {
  if (ctx?.state === 'suspended') void ctx.resume()
}
for (const ev of ['pointerdown', 'keydown'])
  addEventListener(ev, wake, { capture: true })

const voice = () =>
  (node ??= (async () => {
    ctx ??= new AudioContext()
    wake()
    await ctx.audioWorklet.addModule(WORKLET)
    const n = new AudioWorkletNode(ctx, 'chip', {
      outputChannelCount: [2],
      processorOptions: { module: await module() },
    })
    n.connect(ctx.destination)
    return n
  })().catch((e) => {
    node = null
    throw e
  }))

const scene = (inst: Inst) => ({
  writes: Array.from({ length: VOICES }, (_, ch) =>
    channelWrites(inst, ch),
  ).flat(),
})

// one held note of this instrument, levelled to the preview's loudness
async function levelFor(inst: Inst) {
  const key = JSON.stringify(inst)
  if (key === levelled) return gain
  const chip = makeChip(
    (await WebAssembly.instantiate(await module())).exports as never,
  )
  const { fnum, block } = ymPitch(midiToHz(LEVEL_NOTE))
  const x = renderSound(
    chip,
    {
      writes: [
        ...channelWrites(inst, 0),
        ...pitchWrites(0, fnum, block),
        keyWrite(0, true),
      ],
    },
    LEVEL_S,
  )
  gain = levelGain(momentaryMax(x, YM_SAMPLE_RATE))
  levelled = key
  return gain
}

// a free channel first; with all six held, the oldest-allocated one is stolen
function allocate(note: number) {
  const old = held.get(note)
  if (old !== undefined) return old
  const busy = new Set(held.values())
  let ch = [...Array(VOICES).keys()].find((c) => !busy.has(c))
  if (ch === undefined) {
    ch = nextVoice
    nextVoice = (nextVoice + 1) % VOICES
  }
  for (const [k, c] of held) if (c === ch) held.delete(k)
  return ch
}

// the channel is taken before any await, so a note-off that lands meanwhile finds it
export async function noteOn(note: number, inst: Inst) {
  const ch = allocate(note)
  held.set(note, ch)
  wake()
  const n = await voice()
  const g = await levelFor(inst)
  if (held.get(note) !== ch) return // released or stolen while loading
  const { fnum, block } = ymPitch(midiToHz(note))
  n.port.postMessage({
    scene: scene(inst),
    live: [
      keyWrite(ch, false),
      ...pitchWrites(ch, fnum, block),
      keyWrite(ch, true),
    ],
    gain: g,
  })
}

export async function noteOff(note: number) {
  const ch = held.get(note)
  if (ch === undefined) return
  held.delete(note)
  if (!node) return
  ;(await node).port.postMessage({ live: [keyWrite(ch, false)], gain })
}

// an edit while notes sound: the worklet rewrites only the registers that changed
export async function liveInstrument(inst: Inst) {
  if (!node || held.size === 0) return
  ;(await node).port.postMessage({ scene: scene(inst), gain })
}

export const heldNotes = () => [...held.keys()]
