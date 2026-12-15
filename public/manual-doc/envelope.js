import { play, register, snapshot, update } from './audio.js'
import { css, drawWave, fitCanvas, REDRAW, reserveText } from './draw.js'
import { DRAW_PITCH, inst, MUTED, noteScene, op, PERIOD, tlForIndex } from './opn2.js'
import { ENV_VIEW, envelopeCurve, kcodeOf } from './ym2612.js'

// lab 3: a plucked note. A 1:1 pair (algorithm 4, slots 3 and 4 silent) on the chip's envelopes: the
// modulator's is the brightness, the carrier's the volume.
;(() => {
  const $ = (id) => document.getElementById(id)
  const md = $('env-md'), cd = $('env-cd'), play_ = $('env-play')
  if (!md) return
  const ENV_MSG = {
    swell: 'El brillo sube de a poco: la nota empieza suave y se abre, como un bronce que entra.',
    hold: 'El brillo no cae: el timbre queda igual de áspero mientras la nota se apaga. Suena a órgano, no a cuerda.',
    pluck: 'El brillo cae antes que el volumen: el ataque suena brillante y la cola se vuelve un seno suave. Así suena una cuerda pulsada, y así se hacen los pianos eléctricos FM.',
    even: 'El brillo dura tanto como el volumen: la nota se apaga sin cambiar de color.',
  }
  const NOTE_S = 2.5, GATE_S = 2, KCODE = kcodeOf(DRAW_PITCH.fnum, DRAW_PITCH.block)
  const MOD_TL = tlForIndex(3.5) // the brightness at its peak: 3.5 rad of deviation
  // sliders run slow to the right, as times do: position v is decay rate 23 - v (each step ~1.4x longer)
  const d1Of = (v) => 23 - v, posOf = (d1) => 23 - d1
  let modAr = 31, hold = false // a slow attack and a held brightness come only from the presets
  const ops = () => ({
    mod: op({ ar: modAr, d1: hold ? 0 : d1Of(+md.value), sl: 15, tl: MOD_TL }),
    car: op({ d1: d1Of(+cd.value), sl: 15 }),
  })
  const scene = () => { const o = ops(); return noteScene(inst(4, 0, [o.mod, MUTED, o.car, MUTED]), { gate: GATE_S, seconds: NOTE_S }) }
  const lab = register('envlab', { scene, btn: play_, idle: '▶ Tocar nota' })
  // seconds until an envelope is 20 dB below its peak
  const fall20 = (o) => {
    const { perS, db } = envelopeCurve({ ...o, tl: 0 }, { kcode: KCODE, gateS: 99, totalS: 12 })
    const peak = db.findIndex((v) => v < 1), i = db.findIndex((v, k) => k > peak && v >= 20)
    return i < 0 ? Infinity : i / perS
  }
  const secs = (t) => (t === Infinity ? 'más de 10 s' : t.toFixed(2).replace('.', ',') + ' s')
  function draw() {
    const o = ops(), sc = scene()
    $('env-md-o').textContent = hold ? 'se mantiene' : secs(fall20(o.mod))
    $('env-cd-o').textContent = secs(fall20(o.car))
    const c = $('env-curves'), dpr = fitCanvas(c), g = c.getContext('2d'), W = c.width, H = c.height
    g.clearRect(0, 0, W, H)
    // the envelopes in dB, from the chip's envelope generator (TL left out: these are the shapes)
    const curve = (opr, color) => {
      const { perS, db } = envelopeCurve({ ...opr, tl: 0 }, { kcode: KCODE, gateS: GATE_S, totalS: NOTE_S })
      g.strokeStyle = color; g.lineWidth = 2.5 * dpr; g.beginPath()
      for (let x = 0; x <= W; x++) {
        const v = db[Math.min(db.length - 1, Math.round((x / W) * NOTE_S * perS))]
        const yy = 6 * dpr + (Math.min(v, ENV_VIEW.dbRange) / ENV_VIEW.dbRange) * (H - 12 * dpr)
        x ? g.lineTo(x, yy) : g.moveTo(x, yy)
      }
      g.stroke()
    }
    curve(o.mod, css('--ink'))
    curve(o.car, css('--knob'))
    for (const [t, id] of [[0.02, 'env-w0'], [1.0, 'env-w1']]) drawWave($(id), snapshot(sc, t, 3 * PERIOD))
    $('env-say').textContent = modAr < 20 ? ENV_MSG.swell : hold ? ENV_MSG.hold : fall20(o.mod) < fall20(o.car) ? ENV_MSG.pluck : ENV_MSG.even
  }
  play_.addEventListener('click', () => play(lab))
  REDRAW.push(() => { reserveText($('env-say'), Object.values(ENV_MSG)); draw() })
  reserveText($('env-say'), Object.values(ENV_MSG))
  md.addEventListener('input', () => { modAr = 31; hold = false; draw(); update(lab) })
  cd.addEventListener('input', () => { draw(); update(lab) })
  // data-e: modulator attack rate, modulator decay rate (0 = holds), carrier decay rate
  document.querySelectorAll('#envlab [data-e]').forEach((b) => b.addEventListener('click', () => {
    const [a, d, v] = b.dataset.e.split(',').map(Number)
    modAr = a; hold = d === 0; if (!hold) md.value = posOf(d); cd.value = posOf(v)
    draw()
    play(lab)
  }))
  draw()
})()
