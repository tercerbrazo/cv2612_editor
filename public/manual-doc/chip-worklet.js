import { makeChip, makeResampler, YM_SAMPLE_RATE } from './ym2612.js'

// The labs' only sound: opn2.wasm (compiled on the page, passed in processorOptions) resampled to the context rate.
// A message is { scene?, retrigger?, live?, gain, pan? }; sent by audio.js and by the editor's src/audio/live.ts.
const GLIDE_S = 0.3 // gain changes glide, so a re-measured level never pumps
const PAN_GLIDE_S = 0.005 // an output switched on or off without a click
const DC_HZ = 5 // the module's output is AC-coupled; the emulated DAC carries a DC offset

class ChipProcessor extends AudioWorkletProcessor {
  constructor(options) {
    super()
    this.chip = makeChip(new WebAssembly.Instance(options.processorOptions.module).exports)
    this.rs = makeResampler(YM_SAMPLE_RATE, sampleRate)
    this.buf = new Float32Array(1024)
    this.mono = new Float32Array(128)
    this.scene = null
    this.regs = new Map()
    this.events = []
    this.t = 0
    this.gain = 0
    this.target = 0
    this.glide = 1 - Math.exp(-1 / (GLIDE_S * sampleRate))
    this.pan = [1, 1] // left, right: 1 on, 0 off
    this.panTarget = [1, 1]
    this.panGlide = 1 - Math.exp(-1 / (PAN_GLIDE_S * sampleRate))
    this.dcR = 1 - (2 * Math.PI * DC_HZ) / sampleRate
    this.dcX = 0
    this.dcY = 0
    this.port.onmessage = (e) => this.receive(e.data)
  }
  receive(m) {
    if (m.scene && (m.retrigger || !this.scene)) {
      this.scene = m.scene
      this.start()
      this.gain = m.gain
    } else if (m.scene) {
      // same note, new parameters: only the registers that changed, keys stay as they are
      const changed = m.scene.writes.filter(([p, r, v]) => r !== 0x28 && this.regs.get((p << 8) | r) !== v)
      this.write(changed)
      this.scene = m.scene
    }
    if (m.live) this.write(m.live)
    this.target = m.gain
    if (m.pan) this.panTarget = m.pan
  }
  write(writes) {
    for (const [p, r, v] of writes) if (r !== 0x28) this.regs.set((p << 8) | r, v)
    this.chip.write(writes)
  }
  start() {
    this.chip.reset()
    this.regs.clear()
    this.t = 0
    this.write(this.scene.writes)
    this.events = (this.scene.at ?? []).map(([s, w]) => [Math.round(s * YM_SAMPLE_RATE), w]).sort((a, b) => a[0] - b[0])
    if (this.scene.loop) this.events.push([Math.round(this.scene.loop * YM_SAMPLE_RATE), null])
  }
  // chip samples for the resampler, with the scene's timed writes landing on their sample
  pull(n) {
    if (n > this.buf.length) this.buf = new Float32Array(n * 2)
    const out = this.buf.subarray(0, n)
    let done = 0
    while (done < n) {
      const next = this.events[0]
      const k = next ? Math.min(n - done, Math.max(0, next[0] - this.t)) : n - done
      if (k > 0) {
        this.chip.render(out, done, k)
        done += k
        this.t += k
      } else if (next[1]) this.write(this.events.shift()[1])
      else this.start()
    }
    return out
  }
  process(_, outputs) {
    const out = outputs[0]
    if (!this.scene) return true
    if (this.mono.length !== out[0].length) this.mono = new Float32Array(out[0].length)
    this.rs.process(this.mono, (n) => this.pull(n))
    for (let i = 0; i < this.mono.length; i++) {
      const x = this.mono[i]
      this.dcY = x - this.dcX + this.dcR * this.dcY
      this.dcX = x
      this.gain += (this.target - this.gain) * this.glide
      this.mono[i] = this.dcY * this.gain
    }
    out.forEach((ch, c) => {
      let g = this.pan[c]
      for (let i = 0; i < ch.length; i++) {
        g += (this.panTarget[c] - g) * this.panGlide
        ch[i] = this.mono[i] * g
      }
      this.pan[c] = g
    })
    return true
  }
}
registerProcessor('chip', ChipProcessor)
