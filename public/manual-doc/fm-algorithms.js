import { tr } from './lang.js'
import { register, snapshot, toggleSound, update } from './audio.js'
import { drawSpectrum, drawWave, REDRAW } from './draw.js'
import { ALGOS, carriersOf, inst, noteScene, op, PERIOD, SLOT_OF_OP, tlForIndex } from './opn2.js'

// lab 2: the same four operators through each of the 8 algorithms
;(() => {
  const box = document.getElementById('algos'); if (!box) return
  const $ = (id) => document.getElementById(id)
  // fixed operators: slot 4 is always a carrier at x1, so the note never moves; a modulator deviates 1.3 rad
  const MUL = [0, 1, 2, 3, 1], FB = 3, MOD_TL = tlForIndex(1.3)
  let alg = 0
  const chipInst = () => inst(alg, FB, SLOT_OF_OP.map((slot) => op({ mul: MUL[slot], tl: carriersOf(alg).includes(slot) ? 0 : MOD_TL })))
  const lab = register('algolab', { scene: () => noteScene(chipInst()) })
  const S = 42, R = 13
  const cards = ALGOS.map((a, n) => {
    const car = new Set(carriersOf(n))
    const xs = Object.values(a.pos).map((p) => p[0]), ys = Object.values(a.pos).map((p) => p[1])
    const cols = Math.max(...xs) + 1, rows = Math.max(...ys) + 1
    const at = (k) => [a.pos[k][0] * S + S / 2, a.pos[k][1] * S + S / 2]
    let g = ''
    // modulation links end on the target's rim, whatever the angle
    for (const [f, t] of a.e) {
      const [x1, y1] = at(f), [x2, y2] = at(t), d = Math.hypot(x2 - x1, y2 - y1), ux = (x2 - x1) / d, uy = (y2 - y1) / d
      g += `<line class="edge" x1="${(x1 + ux * R).toFixed(1)}" y1="${(y1 + uy * R).toFixed(1)}" x2="${(x2 - ux * (R + 1.5)).toFixed(1)}" y2="${(y2 - uy * (R + 1.5)).toFixed(1)}" stroke="var(--ink)" stroke-width="2" marker-end="url(#arrow-ink)"/>`
    }
    // carriers drop to the output bus, the bus feeds a little speaker
    const bus = rows * S + 6, cx = [...car].map((k) => at(k)[0]), mid = (Math.min(...cx) + Math.max(...cx)) / 2
    if (car.size === 1) {
      // one carrier: a single arrow straight to the speaker
      const [x, y] = at([...car][0])
      g += `<line class="edge out" x1="${x}" y1="${y + R}" x2="${x}" y2="${bus + 13}" stroke="var(--knob)" stroke-width="2" marker-end="url(#arrow-knob)"/>`
    } else {
      for (const k of car) { const [x, y] = at(k); g += `<line class="edge out" x1="${x}" y1="${y + R}" x2="${x}" y2="${bus}" stroke="var(--knob)" stroke-width="2"/>` }
      g += `<line x1="${Math.min(...cx) - 4}" y1="${bus}" x2="${Math.max(...cx) + 4}" y2="${bus}" stroke="var(--knob)" stroke-width="3" stroke-linecap="round"/>`
      g += `<line x1="${mid}" y1="${bus}" x2="${mid}" y2="${bus + 13}" stroke="var(--knob)" stroke-width="2" marker-end="url(#arrow-knob)"/>`
    }
    g += `<g transform="translate(${mid} ${bus + 24})"><path d="M-7 -4 h4 l6 -6 v20 l-6 -6 h-4 z" fill="var(--ink)"/><path d="M6 -3 q4 3 0 6" fill="none" stroke="var(--ink)" stroke-width="1.6" stroke-linecap="round"/></g>`
    // operator 1 feeds back into itself (YM2608 manual p.21-22)
    const [fx, fy] = at(1)
    g += `<path d="M${fx + R * 0.7} ${fy - R * 0.7} C ${fx + R + 12} ${fy - R - 20}, ${fx - R - 12} ${fy - R - 20}, ${fx - R * 0.75} ${fy - R * 0.8}" fill="none" stroke="var(--hot)" stroke-width="1.8" marker-end="url(#arrow-brand)"/>`
    for (const k of [1, 2, 3, 4]) {
      const [x, y] = at(k), c = car.has(k)
      g += `<circle cx="${x}" cy="${y}" r="${R}" fill="${c ? 'var(--knob)' : 'var(--ink)'}" stroke="var(--paper)" stroke-width="1.5"/><text x="${x}" y="${y + 6}" text-anchor="middle" font-size="18" font-weight="700" fill="${c ? 'var(--knob-ink)' : 'var(--paper)'}" font-family="var(--f-mono)">${k}</text>`
    }
    const b = document.createElement('button')
    b.type = 'button'; b.className = 'algo'
    // crop to the drawing: node radius on the sides, the feedback loop above, the speaker below
    const x0 = S / 2 - R - 8, x1 = (cols - 1) * S + S / 2 + R + 8, y0 = S / 2 - R - 22, y1 = bus + 36
    b.innerHTML = `<span class="t">${tr('Algoritmo', 'Algorithm')} ${n}</span><svg viewBox="${x0} ${y0} ${x1 - x0} ${y1 - y0}" data-w="${x1 - x0}" data-h="${y1 - y0}" role="img" aria-label="${tr('algoritmo', 'algorithm')} ${n}">${g}</svg><span class="d">${car.size} ${tr('portadora', 'carrier')}${car.size > 1 ? 's' : ''}</span>`
    b.addEventListener('click', () => select(n))
    box.appendChild(b)
    return b
  })
  // one scale for all eight (a node is the same size in every card), as large as the
  // widest and the tallest drawing allow in the cards as they are laid out now
  const MAX_H = 170
  function sizeDiagrams() {
    const svgs = cards.map((c) => c.querySelector('svg'))
    const maxW = Math.max(...svgs.map((v) => +v.dataset.w)), maxH = Math.max(...svgs.map((v) => +v.dataset.h))
    const inner = cards[0].clientWidth - 14
    if (inner <= 0) return // not laid out (print hides the picker): keep the screen size
    const k = Math.min(inner / maxW, MAX_H / maxH)
    for (const v of svgs) { v.setAttribute('width', Math.round(+v.dataset.w * k)); v.setAttribute('height', Math.round(+v.dataset.h * k)) }
  }
  // the detail block keeps the height of the longest description, so the frame does
  // not jump when another algorithm is picked
  function sizeDetail() {
    const box = document.querySelector('#algolab .algo-detail')
    box.style.minHeight = ''
    let h = 0
    ALGOS.forEach((a, i) => {
      $('algo-name').textContent = `Algoritmo ${i}`; $('algo-what').textContent = a.d; $('algo-use').textContent = a.use
      h = Math.max(h, box.getBoundingClientRect().height)
    })
    box.style.minHeight = Math.ceil(h) + 'px'
  }
  function select(n) {
    alg = n
    cards.forEach((c, i) => c.setAttribute('aria-pressed', i === n ? 'true' : 'false'))
    $('algo-name').textContent = `Algoritmo ${n}`
    $('algo-what').textContent = ALGOS[n].d
    $('algo-use').textContent = ALGOS[n].use
    const w = snapshot(lab.scene(), 0.15, 4 * PERIOD); drawWave($('algo-wave'), w); drawSpectrum($('algo-spec'), w, 4)
    update(lab)
  }
  $('algo-play').addEventListener('click', () => toggleSound($('algo-play'), lab))
  REDRAW.push(() => { sizeDiagrams(); sizeDetail(); select(alg) })
  sizeDiagrams()
  sizeDetail()
  select(0)
})()
