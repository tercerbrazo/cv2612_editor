import { MAX_VOICES } from '../utils/playModes.gen'
import wasmUrl from './opn2.wasm?url'
import type { renderPreview } from './opn2Core'
import { makePolyVoices } from './voiceAlloc.js'
import {
  channelWrites,
  keyWrite,
  levelGain,
  lfoWrite,
  makeChip,
  midiToHz,
  momentaryMax,
  pitchWrites,
  renderSound,
  YM_SAMPLE_RATE,
  ymPitch,
} from './ym2612.js'

type Inst = Parameters<typeof renderPreview>[1]
// an instrument as a cell plays it: with its scene's LFO, on its voice's outputs
export type Heard = { inst: Inst; lfo: number; routing: Routing }

// the tutorial's chip worklet: the same emulator as the preview, but running while keys are held
const WORKLET = '/manual-doc/chip-worklet.js'
const VOICES = MAX_VOICES // all with the edited instrument
const LEVEL_NOTE = 60
const LEVEL_S = 0.8

let wasm: Promise<WebAssembly.Module> | null = null
let ctx: AudioContext | null = null
let node: Promise<AudioWorkletNode> | null = null
const poly = makePolyVoices(VOICES)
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

const scene = ({ inst, lfo }: Heard) => ({
  writes: [
    lfoWrite(lfo),
    ...Array.from({ length: VOICES }, (_, ch) =>
      channelWrites(inst, ch),
    ).flat(),
  ],
})
// OUT 1 on the left, OUT 2 on the right; the emulated chip itself is mono
const pan = ({ routing }: Heard) => [routing & 1, (routing >> 1) & 1]

// one held note of this instrument, its LFO off, levelled to the preview's loudness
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

// the channel is taken before any await, so a note-off that lands meanwhile finds it
export async function noteOn(note: number, heard: Heard) {
  const ch = poly.noteOn(note)
  if (ch < 0) return
  wake()
  const n = await voice()
  const g = await levelFor(heard.inst)
  if (poly.sounding(ch) !== note) return // released or stolen while loading
  const { fnum, block } = ymPitch(midiToHz(note))
  n.port.postMessage({
    scene: scene(heard),
    pan: pan(heard),
    live: [
      keyWrite(ch, false),
      ...pitchWrites(ch, fnum, block),
      keyWrite(ch, true),
    ],
    gain: g,
  })
}

export async function noteOff(note: number) {
  await keysOff([poly.noteOff(note)])
}

// the sustain pedal, as the module's POLY: lifting it keys off the voices it kept
export async function pedal(down: boolean) {
  await keysOff(poly.pedal(down))
}

async function keysOff(chs: number[]) {
  const off = chs.filter((ch) => ch >= 0)
  if (!off.length || !node) return
  ;(await node).port.postMessage({
    live: off.map((ch) => keyWrite(ch, false)),
    gain,
  })
}

// an edit while notes sound: the worklet rewrites only the registers that changed
export async function liveInstrument(heard: Heard) {
  if (!node || heldNotes().length === 0) return
  ;(await node).port.postMessage({
    scene: scene(heard),
    pan: pan(heard),
    gain,
  })
}

export const heldNotes = () =>
  Array.from({ length: VOICES }, (_, i) => poly.sounding(i)).filter(
    (n) => n >= 0,
  )
