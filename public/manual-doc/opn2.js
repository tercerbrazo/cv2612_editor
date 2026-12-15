// FM labs. One DSP function (step4) feeds both the drawings and the audio worklet, so
// what you see is what you hear. It computes phase modulation like the YM2612:
// out = sin(phase + sum of modulator outputs). Feedback depths: YM2608 manual p.21.
const FB = [0, 1 / 16, 1 / 8, 1 / 4, 1 / 2, 1, 2, 4].map((k) => k * Math.PI)
// The 8 algorithms, YM2608 manual p.22-23: edges [from, to], always to a higher slot,
// so slots compute 1..4 in order. `pos` only places the drawing.
const ALGOS = [
  { pos: { 1: [0, 0], 2: [0, 1], 3: [0, 2], 4: [0, 3] }, e: [[1, 2], [2, 3], [3, 4]], d: 'Una sola fila: cada operador modula al siguiente. El sonido más complejo.', use: 'Yamaha sugiere los algoritmos 0 a 3 para timbres de instrumento solista: bajos, leads.' },
  { pos: { 1: [0, 0], 2: [1, 0], 3: [0.5, 1], 4: [0.5, 2] }, e: [[1, 3], [2, 3], [3, 4]], d: 'El 1 y el 2 juntos modulan al 3, que modula al 4.', use: 'Timbres de instrumento solista.' },
  { pos: { 2: [1, 0], 3: [1, 1], 1: [0, 1], 4: [0.5, 2] }, e: [[2, 3], [1, 4], [3, 4]], d: 'El 1 y la pareja 2→3 modulan al 4.', use: 'Timbres de instrumento solista.' },
  { pos: { 1: [0, 0], 2: [0, 1], 3: [1, 1], 4: [0.5, 2] }, e: [[1, 2], [2, 4], [3, 4]], d: 'La pareja 1→2 y el 3 modulan al 4.', use: 'Timbres de instrumento solista.' },
  { pos: { 1: [0, 0], 2: [0, 1], 3: [1, 0], 4: [1, 1] }, e: [[1, 2], [3, 4]], d: 'Dos parejas independientes: dos sonidos FM simples que suenan juntos.', use: 'Dos capas, por ejemplo un ataque y un cuerpo.' },
  { pos: { 1: [1, 0], 2: [0, 1], 3: [1, 1], 4: [2, 1] }, e: [[1, 2], [1, 3], [1, 4]], d: 'El 1 modula a tres portadoras a la vez.', use: 'El mismo color en tres alturas, con multiplier distinto en cada portadora.' },
  { pos: { 1: [0, 0], 2: [0, 1], 3: [1, 1], 4: [2, 1] }, e: [[1, 2]], d: 'Una pareja FM más dos senos puros.', use: 'Un timbre FM con armónicos agregados.' },
  { pos: { 1: [0, 0], 2: [1, 0], 3: [2, 0], 4: [3, 0] }, e: [], d: 'Cuatro senos sin modulación: síntesis aditiva.', use: 'Yamaha lo sugiere para órganos: multiplier distinto en cada operador y detune para el chorus.' },
]
function carriersOf(alg) { return [1, 2, 3, 4].filter((k) => !ALGOS[alg].e.some((ed) => ed[0] === k)) }
// one output sample; st = { ph, prev1 } is advanced in place; mul/lvl are indexed 1..4
function step4(st, alg, mul, lvl, fb, inc, gain) {
  const out = [0, 0, 0, 0, 0]
  for (let k = 1; k <= 4; k++) {
    let m = k === 1 ? fb * st.prev1 : 0
    for (const ed of ALGOS[alg].e) if (ed[1] === k) m += lvl[ed[0]] * out[ed[0]]
    out[k] = Math.sin(2 * Math.PI * mul[k] * st.ph + m)
  }
  st.prev1 = out[1]
  st.ph += inc
  const car = carriersOf(alg)
  let sum = 0
  for (const k of car) sum += gain ? gain[k] * out[k] : out[k]
  return gain ? sum : sum / car.length
}
// attack ramp then exponential decay; decay >= 99 s means "holds"
function envAt(t, attack, decay) {
  if (t < attack) return t / attack
  return decay >= 99 ? 1 : Math.exp(-(t - attack) / decay)
}
const NOTE_S = 2.5
// The chip's envelope generator, ported from Nuked-OPN2 (ym3438.c, LGPL-2.1, Nuke.YKT): a 10-bit
// attenuation per operator, advanced once every 3 samples of the chip's clock/144 output rate.
const CHIP_FS = 8e6 / 144
const EG_TICKS_PER_S = CHIP_FS / 3
const EG_STEPHI = [[0, 0, 0, 0], [1, 0, 0, 0], [1, 0, 1, 0], [1, 1, 1, 0]]
const FN_NOTE = [0, 0, 0, 0, 0, 0, 0, 1, 2, 3, 3, 3, 3, 3, 3, 3]
// key code of a frequency: block and the top fnum bits, as the chip derives it for rate scaling
function kcodeOf(hz) {
  let block = 0, fnum = (hz * 1048576) / CHIP_FS
  while (fnum >= 2048 && block < 7) { fnum /= 2; block++ }
  return (block << 2) | FN_NOTE[(Math.floor(fnum) >> 7) & 15]
}
// op: {ar, d1, sl, d2, rr, rs} as the editor stores them; returns the operator's EG state
function egNew(op, hz) {
  return { op, ksv: kcodeOf(hz) >> (op.rs ^ 3), sl: op.sl | ((op.sl + 1) & 0x10), level: 0x3ff, state: 3, kon: false, prevKon: false }
}
// one EG tick for every operator; g.timer is the chip's 12-bit EG counter
function egTick(g, egs) {
  const shiftLock = g.timer ? 1 + Math.log2(g.timer & -g.timer) : 0
  const low = g.timer & 3
  g.timer = (g.timer + 1) & 0xfff
  for (const e of egs) {
    const o = e.op, konEvent = e.kon && !e.prevKon
    if (konEvent) e.state = 0
    const R = e.state === 0 ? o.ar : e.state === 1 ? o.d1 : e.state === 2 ? o.d2 : o.rr * 2 + 1
    const rate = Math.min(63, 2 * R + e.ksv)
    let inc = 0
    if (R) {
      const sum = ((rate >> 2) + shiftLock) & 15
      if (rate < 48) inc = sum === 12 ? 1 : sum === 13 ? (rate >> 1) & 1 : sum === 14 ? rate & 1 : 0
      else inc = Math.min(4, EG_STEPHI[rate & 3][low] + (rate >> 2) - 11)
    }
    const ratemax = (rate >> 1) === 31
    let level = e.level, add = 0
    const off = (level & 0x3f0) === 0x3f0
    if (konEvent && e.state === 0 && R && ratemax) level = 0
    else if (e.state === 0) {
      if (level === 0) e.state = 1
      else if (inc && !ratemax && e.kon) add = ((~level) << inc) >> 5
    } else if (e.state === 1) {
      if ((level >> 4) === (e.sl << 1)) e.state = 2
      else if (!off && inc) add = 1 << (inc - 1)
    } else if (!off && inc) add = 1 << (inc - 1)
    if (!e.kon) e.state = 3
    if (!konEvent && e.state !== 0 && off) { e.state = 3; level = 0x3ff; add = 0 }
    e.level = (level + add) & 0x3ff
    e.prevKon = e.kon
  }
}
// linear amplitude of an operator: its envelope plus TL (8 steps of the 10-bit scale per TL step, 0.75 dB)
const egAmp = (e) => Math.pow(10, (-Math.min(1023, e.level + (e.op.tl << 3)) * 0.09375) / 20)
const SLOT_OF_OP = [1, 3, 2, 4] // editor operator index -> chip slot (op0=S1, op1=S3, op2=S2, op3=S4)
function wave(P, periods, n = 2048) {
  const st = { ph: 0, prev1: 0 }, w = new Float32Array(n)
  for (let i = 0; i < n; i++) w[i] = step4(st, P.alg, P.mul, P.lvl, FB[P.fb], periods / n, P.gain)
  return w
}

export { FB, ALGOS, carriersOf, step4, envAt, NOTE_S, CHIP_FS, EG_TICKS_PER_S, EG_STEPHI, FN_NOTE, kcodeOf, egNew, egTick, egAmp, SLOT_OF_OP, wave }
