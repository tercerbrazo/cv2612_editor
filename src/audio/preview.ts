import { proxy } from 'valtio'
import wasmUrl from './opn2.wasm?url'
import {
  type Opn2,
  type PreviewInstrument,
  renderKitPreview,
  renderPreview,
  YM_SAMPLE_RATE,
} from './opn2Core'

let chip: Promise<Opn2> | null = null
let ctx: AudioContext | null = null
let playing: AudioBufferSourceNode | null = null

// which preview is sounding, so its button can show it until the sample ends
export const previewUi = proxy<{ playing: string | null }>({ playing: null })

const load = () =>
  (chip ??= fetch(wasmUrl)
    .then((r) =>
      r.ok
        ? r.arrayBuffer()
        : Promise.reject(new Error(`opn2.wasm: HTTP ${r.status}`)),
    )
    .then((bytes) => WebAssembly.instantiate(bytes))
    .then(({ instance }) => instance.exports as unknown as Opn2)
    .catch((e) => {
      chip = null // let the next click retry
      throw e
    }))

// C3 D3 E3 on an emulated YM2612 (Nuked OPN2) at the module's clock; a new preview cuts the last one.
let request = 0

export function stopPreview() {
  request++
  playing?.stop()
  playing = null
  previewUi.playing = null
}

export type PreviewSound =
  | { instrument: PreviewInstrument }
  | { voices: readonly PreviewInstrument[] }

const render = (opn2: Opn2, sound: PreviewSound) =>
  'voices' in sound
    ? renderKitPreview(opn2, sound.voices)
    : renderPreview(opn2, sound.instrument)

export async function previewSound(key: string, sound: PreviewSound) {
  const mine = ++request
  previewUi.playing = key // from the click: loading and rendering take a moment
  let samples: Float32Array<ArrayBuffer>
  try {
    const opn2 = await load()
    ctx ??= new AudioContext()
    if (ctx.state === 'suspended') await ctx.resume()
    samples = render(opn2, sound)
  } catch (e) {
    if (mine === request) previewUi.playing = null
    throw e
  }
  if (mine !== request) return // stopped or replaced while rendering
  const buffer = ctx.createBuffer(1, samples.length, YM_SAMPLE_RATE)
  buffer.copyToChannel(samples, 0)
  playing?.stop()
  const source = ctx.createBufferSource()
  source.buffer = buffer
  source.connect(ctx.destination)
  source.onended = () => {
    if (playing !== source) return
    playing = null
    previewUi.playing = null
  }
  playing = source
  source.start()
}
