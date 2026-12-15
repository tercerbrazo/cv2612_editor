import { toggleSound } from './audio.js'
import { css, cssColor, fitCanvas, MIN_TEXT_PX, REDRAW } from './draw.js'
import { fwData } from './fw.js'
import { morphParams } from './morph.js'
import { carriersOf, EG_TICKS_PER_S, egNew, egTick, SLOT_OF_OP } from './opn2.js'

// recipes: factory instruments (gen_manual_data.py -> #fw-data .recipes) played with the chip's envelopes
;(() => {
  const cards = document.querySelectorAll('.recipe'); if (!cards.length) return
  const fw = fwData()
  if (!fw.recipes) throw new Error('recipes: #fw-data has no recipes: run gen_manual_data.py --inject')
  const HZ = 220, GATE = 1.2, SECONDS = 3
  // the envelope of each operator over one note, sampled from the same EG the sound uses
  function curves(inst) {
    const g = { timer: 0 }, egs = inst.operators.map((op) => { const e = egNew(op, HZ); e.kon = true; return e })
    const out = inst.operators.map(() => []), step = Math.round(EG_TICKS_PER_S / 200)
    for (let k = 0; k < EG_TICKS_PER_S * SECONDS; k++) {
      if (k > EG_TICKS_PER_S * GATE) egs.forEach((e) => (e.kon = false))
      egTick(g, egs)
      if (k % step === 0) egs.forEach((e, i) => out[i].push(Math.min(1023, e.level + (e.op.tl << 3))))
    }
    return out
  }
  function drawEnv(cv, inst) {
    const dpr = fitCanvas(cv), ctx = cv.getContext('2d'), W = cv.width / dpr, H = cv.height / dpr
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0); ctx.clearRect(0, 0, W, H)
    const car = carriersOf(inst.al), cs = curves(inst), y = (att) => 8 + (Math.min(att, 640) / 640) * (H - 22)
    ctx.strokeStyle = cssColor('--line'); ctx.beginPath(); const xg = (GATE / SECONDS) * W; ctx.moveTo(xg, 0); ctx.lineTo(xg, H); ctx.stroke()
    ctx.font = `600 ${MIN_TEXT_PX}px ${css('--f-mono')}`; ctx.fillStyle = cssColor('--muted'); ctx.fillText('soltás', xg + 4, H - 4)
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
      card.querySelector('.rc-open').href = r.link
      const arp = card.id === 'rc-arp', NOTES = [0, 4, 7, 12, 7, 4]
      let trig = 0, timer = null, step = 0
      const lab = { node: null, onSilence: () => clearInterval(timer), params: () => ({ inst: r.inst, hz: HZ * Math.pow(2, (arp ? NOTES[step % NOTES.length] : 0) / 12), gate: arp ? 0.18 : GATE, trigger: trig }) }
      const draw = () => drawEnv(cv, r.inst)
      REDRAW.push(draw); draw()
      btn.addEventListener('click', async () => {
        await toggleSound(btn, lab)
        clearInterval(timer)
        if (lab.node) timer = setInterval(() => { trig++; step++; lab.node?.port.postMessage(lab.params()) }, arp ? 260 : SECONDS * 1000)
      })
    } else {
      // morph: the morph lab's four scenes, swept by a slow LFO (MORPH, everything bound)
      let t0 = 0, raf = 0
      const pos = () => Math.round(127.5 + 127.5 * Math.sin(((performance.now() - t0) / 1000) * 2 * Math.PI * 0.08 - Math.PI / 2))
      const lab = { node: null, onSilence: () => cancelAnimationFrame(raf), params: () => morphParams(pos()) }
      const draw = () => {
        const dpr = fitCanvas(cv), ctx = cv.getContext('2d'), W = cv.width / dpr, H = cv.height / dpr
        ctx.setTransform(dpr, 0, 0, dpr, 0, 0); ctx.clearRect(0, 0, W, H)
        const col = fw.morph.colors, g = ctx.createLinearGradient(0, 0, W, 0); col.forEach((c, i) => g.addColorStop(i / 3, c))
        ctx.globalAlpha = 0.3; ctx.fillStyle = g; ctx.fillRect(0, H / 2 - 8, W, 16); ctx.globalAlpha = 1
        ctx.font = `700 ${MIN_TEXT_PX}px ${css('--f-mono')}`; ctx.fillStyle = cssColor('--fg')
        'ABCD'.split('').forEach((l, i) => ctx.fillText(l, (i / 3) * (W - 12) + 2, H / 2 - 14))
        if (lab.node) { const x = (pos() / 255) * W; ctx.beginPath(); ctx.arc(x, H / 2, 8, 0, 7); ctx.fill() }
      }
      REDRAW.push(draw); draw()
      const loop = () => { draw(); lab.node?.port.postMessage(lab.params()); if (lab.node) raf = requestAnimationFrame(loop) }
      btn.addEventListener('click', async () => { t0 = performance.now(); await toggleSound(btn, lab); if (lab.node) loop(); else draw() })
    }
  })
})()
