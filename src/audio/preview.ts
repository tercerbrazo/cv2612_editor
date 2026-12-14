import wasmUrl from './opn2.wasm?url'
import { Opn2, renderNote, YM_SAMPLE_RATE } from './opn2Core'

let chip: Promise<Opn2> | null = null
let ctx: AudioContext | null = null
let playing: AudioBufferSourceNode | null = null

const load = () =>
  (chip ??= fetch(wasmUrl)
    .then((r) => (r.ok ? r.arrayBuffer() : Promise.reject(new Error(`opn2.wasm: HTTP ${r.status}`))))
    .then((bytes) => WebAssembly.instantiate(bytes))
    .then(({ instance }) => instance.exports as unknown as Opn2)
    .catch((e) => {
      chip = null // let the next click retry
      throw e
    }))

// One C3 on an emulated YM2612 (Nuked OPN2) at the module's clock; a new preview cuts the last one.
export async function previewInstrument(inst: Parameters<typeof renderNote>[1]) {
  const opn2 = await load()
  ctx ??= new AudioContext()
  if (ctx.state === 'suspended') await ctx.resume()
  const samples = renderNote(opn2, inst)
  const buffer = ctx.createBuffer(1, samples.length, YM_SAMPLE_RATE)
  buffer.copyToChannel(samples, 0)
  playing?.stop()
  playing = ctx.createBufferSource()
  playing.buffer = buffer
  playing.connect(ctx.destination)
  playing.start()
}
