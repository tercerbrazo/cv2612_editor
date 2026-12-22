import { tr } from './lang.js'
import { mulRatio } from './num.js'
import { register, toggleSound, update } from './audio.js'
import { css, cssColor, fitCanvas, MIN_TEXT_PX, REDRAW, reserveText } from './draw.js'
import { DRAW_PITCH, inst, MUTED, noteScene, op } from './opn2.js'
import { ENV_VIEW, envelopeCurve, kcodeOf } from './ym2612.js'

// operator lab: one modulator -> carrier pair (algorithm 4, the second pair muted), played with the chip's envelopes
;(() => {
  const root = document.getElementById('oplab'); if (!root) return
  const { gateS: GATE, totalS: SECONDS, dbRange } = ENV_VIEW, KCODE = kcodeOf(DRAW_PITCH.fnum, DRAW_PITCH.block)
  const PARAMS = [
    ['ar', tr('Ataque', 'Attack'), 31], ['d1', tr('Primera caída', 'First decay'), 31], ['sl', tr('Nivel de sustain', 'Sustain level'), 15], ['d2', tr('Segunda caída', 'Second decay'), 31],
    ['rr', 'Release', 15], ['tl', tr('Nivel (al revés)', 'Level (reversed)'), 127], ['mul', 'Multiplier', 15], ['rs', 'Rate scaling', 3],
  ]
  const PRESETS = {
    pluck: { car: op({ d1: 10, sl: 6, d2: 4, rr: 7 }), mod: op({ d1: 12, sl: 15, tl: 24 }) },
    organ: { car: op({ rr: 9 }), mod: op({ tl: 40 }) },
    pad: { car: op({ ar: 12, rr: 4 }), mod: op({ ar: 9, tl: 30, mul: 2 }) },
    bell: { car: op({ d1: 6, sl: 10, d2: 3, rr: 4, mul: 2 }), mod: op({ d1: 5, sl: 8, d2: 2, tl: 22, mul: 7 }) },
  }
  const state = structuredClone(PRESETS.pluck)
  let which = 'car'
  // editor operator order is S1, S3, S2, S4: S1 modulates S2 in algorithm 4; S3 -> S4 stays silent
  const chipInst = () => inst(4, 0, [state.mod, MUTED, state.car, MUTED])
  const lab = register('oplab', { idle: tr('▶ Escuchar', '▶ Listen'), scene: () => noteScene(chipInst(), { gate: GATE, loop: SECONDS }) })
  const sliders = root.querySelector('#op-sliders'), say = root.querySelector('#op-say'), cv = root.querySelector('#op-env')
  const inputs = {}
  for (const [k, name, max] of PARAMS) {
    const l = document.createElement('label')
    l.innerHTML = `${name} · ${k} <output></output><input type="range" min="0" max="${max}" step="1">`
    const i = l.querySelector('input')
    i.addEventListener('input', () => { state[which][k] = +i.value; show(); update(lab) })
    inputs[k] = i; sliders.append(l)
  }
  const TXT = {
    car: tr('La portadora es lo que escuchás: su envolvente es el volumen de la nota.', 'The carrier is what you hear: its envelope is the note\'s volume.'),
    mod: tr('La moduladora no se escucha: su envolvente es el brillo. Si cae rápido, la nota arranca brillante y se apaga hacia un seno.', 'You do not hear the modulator: its envelope is the brightness. If it falls fast, the note starts bright and fades toward a sine.'),
  }
  function draw() {
    const dpr = fitCanvas(cv), ctx = cv.getContext('2d'), W = cv.width / dpr, H = cv.height / dpr
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0); ctx.clearRect(0, 0, W, H)
    const y = (db) => 8 + (Math.min(db, dbRange) / dbRange) * (H - 22), xg = (GATE / SECONDS) * W, mono = css('--f-mono')
    ctx.strokeStyle = cssColor('--line'); ctx.lineWidth = 1; ctx.beginPath(); ctx.moveTo(xg, 0); ctx.lineTo(xg, H); ctx.stroke()
    ctx.font = `700 ${MIN_TEXT_PX}px ${mono}`; ctx.fillStyle = cssColor('--muted'); ctx.fillText(tr('soltás', 'release'), xg + 4, H - 4)
    for (const k of ['mod', 'car']) {
      const { db } = envelopeCurve(state[k], { kcode: KCODE }), sel = k === which
      ctx.strokeStyle = k === 'car' ? cssColor('--accent') : cssColor('--fg'); ctx.globalAlpha = sel ? 1 : 0.35; ctx.lineWidth = sel ? 2.5 : 1.5
      ctx.beginPath(); db.forEach((a, i) => { const x = (i / (db.length - 1)) * W; i ? ctx.lineTo(x, y(a)) : ctx.moveTo(x, y(a)) }); ctx.stroke()
    }
    ctx.globalAlpha = 1; ctx.fillStyle = cssColor('--accent'); ctx.fillText(tr('portadora', 'carrier'), W - 170, 14); ctx.fillStyle = cssColor('--fg'); ctx.fillText(tr('moduladora', 'modulator'), W - 88, 14)
  }
  function show() {
    for (const [k] of PARAMS) { inputs[k].value = state[which][k]; inputs[k].previousElementSibling.textContent = k === 'mul' ? mulRatio(state[which].mul) : state[which][k] }
    root.querySelectorAll('[data-op]').forEach((b) => b.setAttribute('aria-pressed', String(b.dataset.op === which)))
    say.textContent = TXT[which]
    draw()
  }
  root.querySelectorAll('[data-op]').forEach((b) => b.addEventListener('click', () => { which = b.dataset.op; show() }))
  root.querySelectorAll('[data-preset]').forEach((b) => b.addEventListener('click', () => { Object.assign(state, structuredClone(PRESETS[b.dataset.preset])); show(); update(lab, true) }))
  const btn = root.querySelector('#op-play')
  btn.addEventListener('click', () => toggleSound(btn, lab))
  reserveText(say, Object.values(TXT))
  REDRAW.push(draw); show()
})()
