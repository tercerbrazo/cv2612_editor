import { ALGOS, carriersOf, CHIP_FS, EG_STEPHI, EG_TICKS_PER_S, egAmp, egNew, egTick, envAt, FB, FN_NOTE, kcodeOf, NOTE_S, SLOT_OF_OP, step4 } from './opn2.js'

// shared audio: one context; each lab owns one node, made on its first click
let audioCtx = null, fmLoaded = null
const WORKLET = `const FB = ${JSON.stringify(FB)}
const ALGOS = ${JSON.stringify(ALGOS.map((a) => ({ e: a.e })))}
${carriersOf.toString()}
${step4.toString()}
${envAt.toString()}
const NOTE_S = ${NOTE_S}
const CHIP_FS = ${CHIP_FS}, EG_TICKS_PER_S = ${EG_TICKS_PER_S}, EG_STEPHI = ${JSON.stringify(EG_STEPHI)}, FN_NOTE = ${JSON.stringify(FN_NOTE)}, SLOT_OF_OP = ${JSON.stringify(SLOT_OF_OP)}
${kcodeOf.toString()}
${egNew.toString()}
${egTick.toString()}
const egAmp = ${egAmp.toString()}
class FM extends AudioWorkletProcessor {
  constructor() { super(); this.p = null; this.st = { ph: 0, prev1: 0 }; this.n = 0
    this.port.onmessage = (e) => {
      const d = e.data
      if ((d.env || d.inst) && d.trigger !== this.p?.trigger) { this.n = 0; this.st = { ph: 0, prev1: 0 } }
      if (d.inst && d.trigger !== this.p?.trigger) {
        this.g = { timer: 0 }; this.acc = 0
        this.egs = d.inst.operators.map((op) => { const e = egNew(op, d.hz); e.kon = true; return e })
        this.car = carriersOf(d.inst.al); this.mul = [0, 0, 0, 0, 0]; this.lvl = [0, 0, 0, 0, 0]; this.gain = [0, 0, 0, 0, 0]
        d.inst.operators.forEach((op, k) => { this.mul[SLOT_OF_OP[k]] = op.mul === 0 ? 0.5 : op.mul })
      }
      this.p = d
    } }
  process(_, outs) {
    const o = outs[0][0], P = this.p
    if (P) for (let i = 0; i < o.length; i++) {
      if (P.inst) {
        if (this.n++ / sampleRate > P.gate) for (const e of this.egs) e.kon = false
        this.acc += EG_TICKS_PER_S / sampleRate
        while (this.acc >= 1) { egTick(this.g, this.egs); this.acc -= 1 }
        for (let k = 0; k < 4; k++) {
          const slot = SLOT_OF_OP[k], a = egAmp(this.egs[k])
          if (this.car.includes(slot)) { this.gain[slot] = a; this.lvl[slot] = 0 } else { this.lvl[slot] = 2 * Math.PI * a; this.gain[slot] = 0 }
        }
        o[i] = 0.5 * step4(this.st, P.inst.al, this.mul, this.lvl, FB[P.inst.fb], P.hz / sampleRate, this.gain)
      } else if (P.env) {
        const t = this.n++ / sampleRate, E = P.env
        if (t > NOTE_S) { o[i] = 0; continue }
        const k = envAt(t, E.ma, E.md)
        o[i] = 0.25 * envAt(t, 0.005, E.cd) * step4(this.st, P.alg, P.mul, P.lvl.map((l) => l * k), FB[P.fb], 220 / sampleRate)
      } else o[i] = 0.25 * step4(this.st, P.alg, P.mul, P.lvl, FB[P.fb], 220 / sampleRate, P.gain)
      if (this.st.ph > 64) this.st.ph -= 64
    }
    for (let ch = 1; ch < outs[0].length; ch++) outs[0][ch].set(o)
    return true
  }
}
registerProcessor('fm4', FM)`
// every lab that can sound; starting one silences the rest
const SOUNDING = new Set()
function silenceOthers(except) {
  for (const l of SOUNDING) {
    if (l === except) continue
    l.node?.disconnect(); l.node = null; l.onSilence?.()
    if (l.btn) { l.btn.setAttribute('aria-pressed', 'false'); l.btn.textContent = l.idle || '▶ Escuchar' }
    SOUNDING.delete(l)
  }
}
async function toggleSound(btn, lab) {
  lab.btn = btn
  try {
    const ctx = await fmContext()
    if (lab.node) { lab.node.disconnect(); lab.node = null; SOUNDING.delete(lab); btn.setAttribute('aria-pressed', 'false'); btn.textContent = '▶ Escuchar'; return }
    silenceOthers(lab)
    SOUNDING.add(lab)
    lab.node = new AudioWorkletNode(ctx, 'fm4', { outputChannelCount: [2] })
    lab.node.port.postMessage(lab.params())
    lab.node.connect(ctx.destination)
    btn.setAttribute('aria-pressed', 'true'); btn.textContent = '■ Parar'
  } catch (e) { btn.textContent = 'Este navegador no deja reproducir audio acá' }
}

async function audioContext() {
  audioCtx ??= new AudioContext()
  if (audioCtx.state === 'suspended') await audioCtx.resume()
  return audioCtx
}
// fm4 loads on the shared context whichever lab opens it, so a lab that sounds first cannot leave it out
async function fmContext() {
  audioCtx ??= new AudioContext()
  await (fmLoaded ??= audioCtx.audioWorklet.addModule(URL.createObjectURL(new Blob([WORKLET], { type: 'text/javascript' }))))
  return audioContext()
}

export { audioContext, fmContext, SOUNDING, silenceOthers, toggleSound }
