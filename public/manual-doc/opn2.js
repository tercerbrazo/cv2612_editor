import { ALGO_EDGES, carrierSlots, channelWrites, keyWrite, pitchWrites, SLOT_OF_OP } from './ym2612.js'

// The labs' chip vocabulary: algorithms, operator slots and the scenes the labs play (audio.js sounds and levels them).
// The 8 algorithms as drawn: `pos` places each slot, `e` are the chip's edges (ALGO_EDGES, YM2608 manual p.22-23).
const ALGOS = [
  { pos: { 1: [0, 0], 2: [0, 1], 3: [0, 2], 4: [0, 3] }, d: 'Una sola fila: cada operador modula al siguiente. El sonido más complejo.', use: 'Yamaha sugiere los algoritmos 0 a 3 para timbres de instrumento solista: bajos, leads.' },
  { pos: { 1: [0, 0], 2: [1, 0], 3: [0.5, 1], 4: [0.5, 2] }, d: 'El 1 y el 2 juntos modulan al 3, que modula al 4.', use: 'Timbres de instrumento solista.' },
  { pos: { 2: [1, 0], 3: [1, 1], 1: [0, 1], 4: [0.5, 2] }, d: 'El 1 y la pareja 2→3 modulan al 4.', use: 'Timbres de instrumento solista.' },
  { pos: { 1: [0, 0], 2: [0, 1], 3: [1, 1], 4: [0.5, 2] }, d: 'La pareja 1→2 y el 3 modulan al 4.', use: 'Timbres de instrumento solista.' },
  { pos: { 1: [0, 0], 2: [0, 1], 3: [1, 0], 4: [1, 1] }, d: 'Dos parejas independientes: dos sonidos FM simples que suenan juntos.', use: 'Dos capas, por ejemplo un ataque y un cuerpo.' },
  { pos: { 1: [1, 0], 2: [0, 1], 3: [1, 1], 4: [2, 1] }, d: 'El 1 modula a tres portadoras a la vez.', use: 'El mismo color en tres alturas, con multiplier distinto en cada portadora.' },
  { pos: { 1: [0, 0], 2: [0, 1], 3: [1, 1], 4: [2, 1] }, d: 'Una pareja FM más dos senos puros.', use: 'Un timbre FM con armónicos agregados.' },
  { pos: { 1: [0, 0], 2: [1, 0], 3: [2, 0], 4: [3, 0] }, d: 'Cuatro senos sin modulación: síntesis aditiva.', use: 'Yamaha lo sugiere para órganos: multiplier distinto en cada operador y detune para el chorus.' },
].map((a, n) => ({ ...a, e: ALGO_EDGES[n] }))
const carriersOf = carrierSlots
// fnum 1024, block 3: 217.0 Hz, exactly 256 chip samples a period, so drawn windows hold whole periods
const DRAW_PITCH = { fnum: 1024, block: 3 }
const PERIOD = 256
// an operator as the editor stores it, sounding plain unless told otherwise
const op = (o) => ({ ar: 31, d1: 0, sl: 0, d2: 0, rr: 8, tl: 0, mul: 1, rs: 0, am: 0, det: 0, ...o })
const MUTED = op({ tl: 127 })
const inst = (al, fb, operators) => ({ al, fb, ams: 0, fms: 0, operators })
// a full-level modulator moves the carrier's phase by +-8 pi (ym3438.c: 14-bit output, mod >>= 1, 10-bit phase)
const FULL_DEVIATION = 8 * Math.PI
const tlForIndex = (rad) => (rad <= 0 ? 127 : Math.max(0, Math.min(127, Math.round((20 / 0.75) * Math.log10(FULL_DEVIATION / rad)))))
const indexOfTl = (tl) => (tl >= 127 ? 0 : FULL_DEVIATION * 10 ** (-0.75 * tl / 20))
// key held from 0; with gate, released then; with loop, the whole scene starts again every loop seconds
function noteScene(instrument, { pitch = DRAW_PITCH, ch = 0, gate, loop, seconds } = {}) {
  return {
    writes: [...channelWrites(instrument, ch), ...pitchWrites(ch, pitch.fnum, pitch.block), keyWrite(ch, true)],
    at: gate === undefined ? [] : [[gate, [keyWrite(ch, false)]]],
    ...(loop ? { loop } : {}),
    ...(seconds ? { seconds } : {}),
  }
}

export { ALGOS, carriersOf, SLOT_OF_OP, DRAW_PITCH, PERIOD, op, MUTED, inst, tlForIndex, indexOfTl, noteScene }
