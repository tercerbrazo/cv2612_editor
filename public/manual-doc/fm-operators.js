import { tr } from './lang.js'
import { num, ratio } from './num.js'
import { isSounding, register, snapshot, toggleSound, update } from './audio.js'
import { fitDiagram } from './diagram-fit.js'
import { css, drawSpectrum, drawWave, MIN_TEXT_PX, REDRAW, reserveText } from './draw.js'
import { inst, MUTED, noteScene, op, PERIOD, tlForIndex } from './opn2.js'

// lab 1: two operators = algorithm 4 with slots 3 and 4 silent, so slot 1 modulates slot 2
const FB = [0, 1 / 16, 1 / 8, 1 / 4, 1 / 2, 1, 2, 4].map((k) => k * Math.PI) // depth per step, YM2608 manual p.21; drawn in the diagram
;(() => {
  const $ = (id) => document.getElementById(id)
  const idx = $('lab-index'), rat = $('lab-ratio'), fbk = $('lab-fb'), say = $('lab-say')
  if (!idx) return
  const mulOf = (m) => (m === 0 ? 0.5 : m) // MUL 0 = x1/2 (p.26)
  // editor operator order S1, S3, S2, S4: the modulator's level is its TL, at the chip's own deviation scale
  const chipInst = () => inst(4, +fbk.value, [op({ tl: tlForIndex(+idx.value), mul: +rat.value }), MUTED, op({}), MUTED])
  const lab = register('fmlab', { params: () => ({ alg: 4, mul: [0, mulOf(+rat.value), 1, 0, 0], lvl: [0, +idx.value, 0, 0, 0], fb: +fbk.value }), scene: () => noteScene(chipInst()) })
  const MSG = {
    none: tr('Sin modulación: casi un seno puro; las barritas chicas son del propio chip.', 'No modulation: almost a pure sine; the small bars come from the chip itself.'),
    half: tr(`Multiplier ${ratio(0.5)}: aparecen armónicos entre medio de los de la nota (barras rojas). Suena una octava más grave y más hueco.`, `Multiplier ${ratio(0.5)}: harmonics appear in between the note's (red bars). It sounds an octave lower and hollower.`),
    high: tr('Relación alta: los armónicos siguen en múltiplos de la nota, pero lejos y con huecos. Metálico, campana afinada.', 'High ratio: the harmonics are still multiples of the note, but far apart and with gaps. Metallic, a tuned bell.'),
    int: tr('Relación entera: los armónicos caen en múltiplos de la nota (barras blancas). Suena afinado.', 'Integer ratio: the harmonics land on multiples of the note (white bars). It sounds in tune.'),
    noisy: tr(' Feedback alto: el espectro se llena, tiende a ruido.', ' High feedback: the spectrum fills up, it tends to noise.'),
  }
  const message = (P) => (P.lvl[1] === 0 ? MSG.none : P.mul[1] === 0.5 ? MSG.half : P.mul[1] >= 5 ? MSG.high : MSG.int) + (P.fb >= 6 ? MSG.noisy : '')
  const allMessages = () => [MSG.none, MSG.half, MSG.high, MSG.int].flatMap((m) => [m, m + MSG.noisy])
  function draw() {
    const P = lab.params(), mul = P.mul[1]
    $('lab-index-o').textContent = num(P.lvl[1], 1)
    $('lab-ratio-o').textContent = ratio(mul)
    $('lab-fb-o').textContent = P.fb
    const w = snapshot(lab.scene(), 0.15, 4 * PERIOD); drawWave($('lab-wave'), w); drawSpectrum($('lab-spec'), w, 4)
    say.textContent = message(P)
    diagram(P)
    update(lab)
  }
  // modulator -> carrier -> speaker. The two links are the signals themselves, moving:
  // M->P is the modulator wave (height = level, density = multiplier), P->speaker is the
  // modulated output: the textbook formula at a visible speed (the sound and the plots below are the chip).
  const svgEl = $('lab-diagram')
  const FB_TXT = ['0', 'π/16', 'π/8', 'π/4', 'π/2', 'π', '2π', '4π'] // depth per step, YM2608 manual p.21
  const bumpFb = () => { fbk.value = (+fbk.value + 1) % 8; draw() }
  svgEl.addEventListener('click', (e) => { if (e.target.closest('.fb-hit')) bumpFb() })
  svgEl.addEventListener('keydown', (e) => { if (e.target.closest('.fb-hit') && (e.key === 'Enter' || e.key === ' ')) { e.preventDefault(); bumpFb() } })
  // x of modulator, carrier and speaker; the compact one keeps its labels legible on a phone
  const WIDE = { w: 520, m: 68, p: 326, s: 470, font: 13 }, COMPACT = { w: 350, m: 62, p: 232, s: 318, font: 15 }
  let G = WIDE
  let diagP = null, tAnim = 0, visible = false, raf = 0
  const still = window.matchMedia('(prefers-reduced-motion: reduce)').matches
  function diagram(P) {
    diagP = P
    const room = svgEl.parentElement.clientWidth
    const g = room && (room * WIDE.font) / WIDE.w < MIN_TEXT_PX ? COMPACT : WIDE
    G = g; svgEl.setAttribute('viewBox', `0 -12 ${G.w} 136`)
    const fb = P.fb, mul = P.mul[1], ink = 'var(--fg)', green = 'var(--accent)', font = css('--f-mono'), mono = css('--f-mono'), on = isSounding(lab)
    const op = (x, fill, txt, label) => `<circle cx="${x}" cy="62" r="26" fill="${fill}"/>
      <text x="${x}" y="69" text-anchor="middle" font-size="20" font-weight="700" fill="var(--bg)" font-family="${font}">${txt}</text>
      <text x="${x}" y="112" text-anchor="middle" font-size="${G.font + 2}" fill="${ink}" font-family="${font}">${label}</text>`
    const speaker = `<g transform="translate(${G.s} 62)">
      <path d="M-14 -9 h9 l13 -12 v42 l-13 -12 h-9 z" fill="${ink}"/>
      <path d="M14 -9 q8 9 0 18" fill="none" stroke="${ink}" stroke-width="2.5" stroke-linecap="round" opacity="${on ? 1 : 0.35}"/>
      <path d="M20 -16 q14 16 0 32" fill="none" stroke="${ink}" stroke-width="2.5" stroke-linecap="round" opacity="${on ? 1 : 0.2}"/></g>`
    svgEl.innerHTML = `
      <g class="fb-hit" role="button" tabindex="0" aria-label="${tr('Subir el feedback', 'Raise the feedback')}">
        <title>${tr('Feedback: la salida de la moduladora vuelve a entrar en ella misma (hoja de datos del YM2608, p. 21). Tocá para subirlo.', 'Feedback: the modulator\'s output feeds back into itself (YM2608 datasheet, p. 21). Tap to raise it.')}</title>
        <path d="M${loopD()}" fill="none" stroke="transparent" stroke-width="22"/>
        <path id="fb-loop" d="M${loopD()}" fill="none" stroke="var(--hot)" stroke-width="1.5" ${fb ? 'opacity="0.35"' : 'stroke-dasharray="3 5" opacity="0.45"'} marker-end="url(#arrow-brand)"/>
        <polyline id="trace-fb" fill="none" stroke="var(--hot)" stroke-width="${1.5 + fb * 0.3}" stroke-linejoin="round"/>
        <text x="${G.m}" y="2" text-anchor="middle" font-size="${G.font}" fill="var(--hot)" font-family="${font}">${fb ? `feedback ${fb} · ${FB_TXT[fb]}` : 'feedback 0'}</text>
      </g>
      <text x="${(G.m + G.p) / 2}" y="40" text-anchor="middle" font-size="${G.font}" fill="${ink}" font-family="${font}" opacity="0.8">${P.lvl[1] === 0 ? tr('sin modulación', 'no modulation') : tr('nivel ', 'level ') + num(P.lvl[1], 1)}</text>
      <polyline id="trace-mod" fill="none" stroke="${ink}" stroke-width="2.5" stroke-linejoin="round"/>
      <polyline id="trace-out" fill="none" stroke="${green}" stroke-width="2.5" stroke-linejoin="round"/>
      ${op(G.m, ink, 'M', tr('moduladora ', 'modulator ') + ratio(mul))}
      ${op(G.p, green, 'P', tr('portadora ×1', 'carrier ×1'))}
      ${speaker}`
    fitDiagram(svgEl)
    traces()
  }
  // modulator output with its own feedback, sampled finely (200 per carrier period) so the
  // feedback shape shows; the textbook recursion (out = sin(phase + FB * previous))
  const SPP = 200
  function modSeries(n, ph0, m, fbDepth) {
    const out = new Float32Array(n), warm = SPP
    let prev = 0
    for (let i = -warm; i < n; i++) {
      const v = Math.sin(2 * Math.PI * m * (ph0 + i / SPP) + fbDepth * prev)
      prev = v
      if (i >= 0) out[i] = v
    }
    return out
  }
  // point at parameter u of the loop's cubic, and its unit normal
  const loop = () => [[G.m + 26, 56], [G.m + 50, 4], [G.m - 50, 4], [G.m - 26, 56]]
  const loopD = () => { const [a, b, c, d] = loop(); return `${a} C ${b}, ${c}, ${d}` } // after the M
  function onLoop(u) {
    const [a, b, c, d] = loop(), k = 1 - u
    const pt = (i) => k * k * k * a[i] + 3 * k * k * u * b[i] + 3 * k * u * u * c[i] + u * u * u * d[i]
    const dv = (i) => 3 * k * k * (b[i] - a[i]) + 6 * k * u * (c[i] - b[i]) + 3 * u * u * (d[i] - c[i])
    const dx = dv(0), dy = dv(1), len = Math.hypot(dx, dy) || 1
    return [pt(0), pt(1), -dy / len, dx / len]
  }
  function traces() {
    if (!diagP) return
    const P = diagP, I = P.lvl[1], m = P.mul[1], fbd = FB[P.fb], amp = Math.min(22, I * 6), L = 56 // px per carrier period
    // one signal for the whole picture: the modulator as it leaves M, starting at the current time
    const m0 = G.m + 28, m1 = G.p - 28, o0 = G.p + 28, o1 = G.s - 24
    const span = (m1 - m0) / L, sig = modSeries(Math.ceil(span * SPP) + 2, -tAnim, m, fbd)
    const at = (periods) => sig[Math.min(sig.length - 1, Math.max(0, Math.round(periods * SPP)))]
    let a = '', b = '', c = ''
    for (let x = m0; x <= m1; x += 2) a += `${x},${(62 - amp * at((x - m0) / L)).toFixed(1)} `
    // the output at the carrier: sin(carrier phase + level x modulator)
    const out = modSeries(Math.ceil(((o1 - o0) / L) * SPP) + 2, -tAnim, m, fbd)
    for (let x = o0; x <= o1; x += 2) {
      const per = (x - o0) / L, mv = out[Math.min(out.length - 1, Math.round(per * SPP))]
      b += `${x},${(62 - 16 * Math.sin(2 * Math.PI * (per - tAnim) + I * mv)).toFixed(1)} `
    }
    // the feedback loop carries the modulator output back to its own input
    if (P.fb) for (let i = 0; i <= 40; i++) {
      const u = i / 40, [x, y, nx, ny] = onLoop(u), v = at(u * 1.5) * (2 + P.fb * 0.6)
      c += `${(x + nx * v).toFixed(1)},${(y + ny * v).toFixed(1)} `
    }
    svgEl.querySelector('#trace-mod')?.setAttribute('points', a)
    svgEl.querySelector('#trace-out')?.setAttribute('points', b)
    svgEl.querySelector('#trace-fb')?.setAttribute('points', c)
  }
  function tick() { raf = 0; if (!visible || still) return; tAnim += 0.012; traces(); raf = requestAnimationFrame(tick) }
  new IntersectionObserver(([e]) => { visible = e.isIntersecting; if (visible && !raf) raf = requestAnimationFrame(tick) }).observe(svgEl)
  $('lab-play').addEventListener('click', async () => { await toggleSound($('lab-play'), lab); diagram(lab.params()) })
  ;[idx, rat, fbk].forEach((el) => el.addEventListener('input', draw))
  document.querySelectorAll('#fmlab [data-p]').forEach((b) => b.addEventListener('click', () => {
    const [i, r, f] = b.dataset.p.split(',').map(Number); idx.value = i; rat.value = r; fbk.value = f; draw()
  }))
  REDRAW.push(() => { reserveText(say, allMessages()); draw() })
  reserveText(say, allMessages())
  draw()
})()
