import { isSounding, register, toggleSound, update } from './audio.js'
import { css, cssColor, fitCanvas, MIN_TEXT_PX, REDRAW } from './draw.js'
import { fwData } from './fw.js'
import { MORPH_NOTE, morphParams } from './morph.js'
import { carriersOf, noteScene, SLOT_OF_OP } from './opn2.js'
import { ENV_VIEW, envelopeCurve, kcodeOf, midiToHz, pitchWrites, keyWrite, ymPitch } from './ym2612.js'

// recipes: factory instruments (gen_manual_data.py -> #fw-data .recipes) played with the chip's envelopes
;(() => {
  const cards = document.querySelectorAll('.recipe'); if (!cards.length) return
  const fw = fwData()
  if (!fw.recipes) throw new Error('recipes: #fw-data has no recipes: run gen_manual_data.py --inject')
  // the knob face as a clock: zone z of `zones` equal ones over a 300-degree travel, to the half hour
  const dialClock = (z, zones) => {
    const halves = Math.round((((-150 + (300 * (z + 0.5)) / zones) / 30) + 12) * 2), h = Math.floor(halves / 2) % 12 || 12
    return `${h === 1 ? 'la 1' : `las ${h}`}${halves % 2 ? ' y media' : ''} en la perilla`
  }
  const NOTE = 57, PITCH = ymPitch(midiToHz(NOTE)), { gateS: GATE, totalS: SECONDS, dbRange } = ENV_VIEW
  // the envelope of each operator over one note, in dB with its TL, from the same EG the chip runs
  const curves = (inst) => inst.operators.map((op) => envelopeCurve(op, { kcode: kcodeOf(PITCH.fnum, PITCH.block) }).db)
  function drawEnv(cv, inst) {
    const dpr = fitCanvas(cv), ctx = cv.getContext('2d'), W = cv.width / dpr, H = cv.height / dpr
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0); ctx.clearRect(0, 0, W, H)
    const car = carriersOf(inst.al), cs = curves(inst), y = (db) => 8 + (Math.min(db, dbRange) / dbRange) * (H - 22)
    ctx.strokeStyle = cssColor('--line'); ctx.beginPath(); const xg = (GATE / SECONDS) * W; ctx.moveTo(xg, 0); ctx.lineTo(xg, H); ctx.stroke()
    ctx.font = `700 ${MIN_TEXT_PX}px ${css('--f-mono')}`; ctx.fillStyle = cssColor('--muted'); ctx.fillText('soltás', xg + 4, H - 4)
    cs.forEach((c, i) => {
      const slot = SLOT_OF_OP[i], isCar = car.includes(slot)
      ctx.strokeStyle = isCar ? cssColor('--accent') : cssColor('--fg'); ctx.lineWidth = isCar ? 2.5 : 1.5; ctx.beginPath()
      c.forEach((a, k) => { const x = (k / (c.length - 1)) * W; k ? ctx.lineTo(x, y(a)) : ctx.moveTo(x, y(a)) })
      ctx.stroke()
    })
    // legend: a swatch of each line's stroke before its name, right-aligned
    ctx.textAlign = 'right'
    let x = W - 6
    for (const [label, color, lw] of [['moduladoras', cssColor('--fg'), 1.5], ['portadoras', cssColor('--accent'), 2.5]]) {
      ctx.fillStyle = color; ctx.fillText(label, x, 16); x -= ctx.measureText(label).width + 6
      ctx.strokeStyle = color; ctx.lineWidth = lw; ctx.beginPath(); ctx.moveTo(x - 16, 12); ctx.lineTo(x, 12); ctx.stroke(); x -= 30
    }
    ctx.textAlign = 'left'; ctx.lineWidth = 1
  }
  cards.forEach((card) => {
    const btn = card.querySelector('button.play'), cv = card.querySelector('canvas')
    if (card.dataset.recipe) {
      const r = fw.recipes[card.dataset.recipe]
      if (!r) throw new Error(`recipes: no data for ${card.dataset.recipe}`)
      card.querySelectorAll('[data-dial]').forEach((b) => (b.textContent = r.dial))
      card.querySelectorAll('[data-dial-clock]').forEach((b) => (b.textContent = dialClock(r.dial, fw.instruments.length + 1)))
      card.querySelector('.rc-open').href = r.link
      const arp = card.id === 'rc-arp', NOTES = [0, 4, 7, 12, 7, 4], STEP_S = 0.26, ARP_GATE = 0.18
      // the arpeggio: one note every STEP_S, each its own key-on, looping
      const arpAt = () => NOTES.flatMap((n, i) => {
        const p = ymPitch(midiToHz(NOTE + n))
        return [[i * STEP_S, [...pitchWrites(0, p.fnum, p.block), keyWrite(0, true)]], [i * STEP_S + ARP_GATE, [keyWrite(0, false)]]]
      })
      const scene = () => arp
        ? { writes: noteScene(r.inst, { pitch: PITCH }).writes.slice(0, -1), at: arpAt(), loop: NOTES.length * STEP_S }
        : noteScene(r.inst, { pitch: PITCH, gate: GATE, loop: SECONDS })
      const lab = register(card.id, { scene })
      const draw = () => drawEnv(cv, r.inst)
      REDRAW.push(draw); draw()
      btn.addEventListener('click', () => toggleSound(btn, lab))
    } else {
      // morph: the morph lab's four scenes, swept by a slow LFO (MORPH, everything bound)
      let t0 = 0, raf = 0
      const pos = () => Math.round(127.5 + 127.5 * Math.sin(((performance.now() - t0) / 1000) * 2 * Math.PI * 0.08 - Math.PI / 2))
      const lab = register(card.id, {
        onSilence: () => cancelAnimationFrame(raf),
        scene: () => noteScene(morphParams(pos()), MORPH_NOTE),
        // levelled over the sweep, so the level holds while it moves
        measure: () => [0, 85, 170, 255].map((p) => noteScene(morphParams(p), MORPH_NOTE)),
        loudKey: () => 'recipe morph',
      })
      const draw = () => {
        const dpr = fitCanvas(cv), ctx = cv.getContext('2d'), W = cv.width / dpr, H = cv.height / dpr
        ctx.setTransform(dpr, 0, 0, dpr, 0, 0); ctx.clearRect(0, 0, W, H)
        const col = fw.morph.colors, g = ctx.createLinearGradient(0, 0, W, 0); col.forEach((c, i) => g.addColorStop(i / 3, c))
        ctx.globalAlpha = 0.3; ctx.fillStyle = g; ctx.fillRect(0, H / 2 - 8, W, 16); ctx.globalAlpha = 1
        ctx.font = `700 ${MIN_TEXT_PX}px ${css('--f-mono')}`; ctx.fillStyle = cssColor('--fg')
        'ABCD'.split('').forEach((l, i) => ctx.fillText(l, (i / 3) * (W - 12) + 2, H / 2 - 14))
        if (isSounding(lab)) { const x = (pos() / 255) * W; ctx.beginPath(); ctx.arc(x, H / 2, 8, 0, 7); ctx.fill() }
      }
      REDRAW.push(draw); draw()
      const loop = () => { draw(); update(lab); if (isSounding(lab)) raf = requestAnimationFrame(loop) }
      btn.addEventListener('click', async () => { t0 = performance.now(); await toggleSound(btn, lab); if (isSounding(lab)) loop(); else draw() })
    }
  })
})()
