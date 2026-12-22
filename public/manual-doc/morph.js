import { tr } from './lang.js'
import { register, snapshot, toggleSound, update } from './audio.js'
import { drawSpectrum, drawWave, REDRAW } from './draw.js'
import { fwData, nearestScene, scenePositions } from './fw.js'
import { PANEL_SWEEP } from './knob.js'
import { mulRatio } from './num.js'
import { carriersOf, inst, noteScene, op, PERIOD, SLOT_OF_OP } from './opn2.js'

// the X/Y/Z lab and the recipes play the same four scenes; unset while #morphlab is absent
let morphParams, BRIGHT_OPS
// a morphing sound is heard as repeated notes; levelled on its first 0.8 s, where a note peaks
const MORPH_NOTE = { gate: 1.2, loop: 1.6, seconds: 0.8 }

// lab 4: the knob morph. Values per knob position come from the firmware's own morph
// code (gen_manual_data.py -> #fw-data .morph), played on the chip as the module would.
;(() => {
  const box = document.getElementById('morphlab'); if (!box) return
  const fw = fwData().morph
  if (!fw) throw new Error('manual: #fw-data lacks this section: run gen_manual_data.py --inject')
  const $ = (id) => document.getElementById(id)
  const knob = $('morph-knob'), key = (k) => fw.keys.indexOf(k)
  let pos = 0 // knob position 0..255, as the firmware sees it (w = pos - 128)
  // A and D where the panel drawing marks them; B and C a third of the travel each
  const SWEEP = PANEL_SWEEP, angleOf = (v) => -SWEEP + (v / 255) * 2 * SWEEP
  const SCENE_POS = scenePositions(fw.segment)
  const row = () => fw.table[pos]
  const OP_KEYS = ['ar', 'd1', 'sl', 'd2', 'rr', 'tl', 'mul', 'det', 'rs', 'am']
  // "the brightness" binds a fixed set of operator levels, as the module stores bindings: scene B's modulators
  const B_CARRIERS = new Set(carriersOf(fw.table[SCENE_POS[1]][key('al')]))
  BRIGHT_OPS = [0, 1, 2, 3].filter((i) => !B_CARRIERS.has(SLOT_OF_OP[i]))
  if (!BRIGHT_OPS.length) throw new Error(`morph lab: scene B (${fw.scenes[1]}) has no modulators to call the brightness`)
  // the instrument at knob position p; brightAt: where those levels come from, when an axis moves only them
  function paramsAt(p, brightAt = p) {
    const r = fw.table[p], alg = r[key('al')]
    const ops = [0, 1, 2, 3].map((i) => {
      const o = op(Object.fromEntries(OP_KEYS.map((k) => [k, r[key(k + '.' + i)]])))
      if (BRIGHT_OPS.includes(i)) o.tl = fw.table[brightAt][key('tl.' + i)]
      return o
    })
    return { ...inst(alg, r[key('fb')], ops), ams: r[key('ams')], fms: r[key('fms')] }
  }
  const params = () => paramsAt(pos)
  morphParams = paramsAt
  const SHOW = [['al', tr('algoritmo', 'algorithm')], ['fb', 'feedback'], ...[0, 2, 1, 3].flatMap((op) => [['tl.' + op, `op ${SLOT_OF_OP[op]}<br>tl`], ['mul.' + op, `op ${SLOT_OF_OP[op]}<br>mul`]])]
  const JUMPS = new Set(['al'])
  const cell = (k, v) => (k.startsWith('mul.') ? mulRatio(v) : v)
  const COL = fw.colors // A-D as the LED shows them (config-mode slot colours)
  // share of the second scene of the pair, the way lerp() weighs it
  const share = (t) => (t <= -127 ? 0 : t >= 127 ? 1 : (t + 128) / 256)
  $('morph-ticks').innerHTML = fw.scenes.map((n, i) => `<li data-i="${i}"><i style="--c:${COL[i]}"></i><b>${'ABCD'[i]}</b>${n}</li>`).join('')
  function drawKnob() {
    const a = angleOf(pos), rad = (d) => ((d - 90) * Math.PI) / 180, R = 78
    let g = '<defs>'
    for (let i = 0; i < 3; i++) g += `<linearGradient id="seg${i}" gradientUnits="userSpaceOnUse" x1="${Math.cos(rad(angleOf(SCENE_POS[i]))) * (R + 16)}" y1="${Math.sin(rad(angleOf(SCENE_POS[i]))) * (R + 16)}" x2="${Math.cos(rad(angleOf(SCENE_POS[i + 1]))) * (R + 16)}" y2="${Math.sin(rad(angleOf(SCENE_POS[i + 1]))) * (R + 16)}"><stop offset="0" stop-color="${COL[i]}"/><stop offset="1" stop-color="${COL[i + 1]}"/></linearGradient>`
    g += '</defs>'
    const active = fw.segment[pos][0]
    for (let i = 0; i < 3; i++) {
      const d0 = angleOf(SCENE_POS[i]), d1 = angleOf(SCENE_POS[i + 1]), rr = R + 16
      const x0 = Math.cos(rad(d0)) * rr, y0 = Math.sin(rad(d0)) * rr, x1 = Math.cos(rad(d1)) * rr, y1 = Math.sin(rad(d1)) * rr
      g += `<path d="M${x0} ${y0} A${rr} ${rr} 0 0 1 ${x1} ${y1}" fill="none" stroke="url(#seg${i})" stroke-width="${i === active ? 9 : 3}" stroke-linecap="round" opacity="${i === active ? 1 : 0.45}"/>`
    }
    SCENE_POS.forEach((v, i) => {
      const d = angleOf(v), x = Math.cos(rad(d)) * (R + 16), y = Math.sin(rad(d)) * (R + 16)
      const lx = Math.cos(rad(d)) * (R + 38), ly = Math.sin(rad(d)) * (R + 38)
      g += `<g class="scene" data-v="${v}"><circle cx="${x}" cy="${y}" r="7" fill="${COL[i]}" stroke="var(--bg)" stroke-width="1.5"/><text x="${lx}" y="${ly + 7}" text-anchor="middle" font-size="22" fill="var(--fg)" font-family="var(--f-panel)" font-weight="600">${'ABCD'[i]}</text><circle cx="${lx}" cy="${ly}" r="20" fill="transparent"/></g>`
    })
    g += `<text x="0" y="118" text-anchor="middle" font-size="18" fill="var(--fg)" font-family="var(--f-panel)" font-weight="500">PATCH</text>`
    g += `<g transform="rotate(${a})"><circle r="${R}" fill="var(--hw-ink)" stroke="var(--line)"/><circle r="${R * 0.82}" fill="var(--knob-hw)"/><line x1="0" y1="0" x2="0" y2="${-R * 0.83}" stroke="var(--hw-ink)" stroke-width="9" stroke-linecap="round"/></g>`
    knob.innerHTML = g
    knob.setAttribute('aria-valuenow', pos)
    knob.setAttribute('aria-valuetext', tr('más cerca de ', 'closest to ') + 'ABCD'[nearestScene(pos, SCENE_POS)] + ' · ' + pos)
  }
  function setPos(v) { pos = Math.max(0, Math.min(255, Math.round(v))); drawKnob(); draw() }
  knob.addEventListener('pointerdown', (e) => {
    const sc = e.target.closest('.scene')
    if (sc) { setPos(+sc.dataset.v); return }
    knob.setPointerCapture(e.pointerId)
    const move = (ev) => {
      const r = knob.getBoundingClientRect(), cx = r.left + r.width / 2, cy = r.top + r.height * (125 / 250)
      let d = (Math.atan2(ev.clientY - cy, ev.clientX - cx) * 180) / Math.PI + 90
      if (d > 180) d -= 360
      if (Math.abs(d) > SWEEP) d = d > 0 ? SWEEP : -SWEEP
      setPos(((d + SWEEP) / (2 * SWEEP)) * 255)
    }
    move(e)
    knob.onpointermove = move
    knob.onpointerup = knob.onpointercancel = () => { knob.onpointermove = null }
  })
  knob.addEventListener('wheel', (e) => { e.preventDefault(); setPos(pos + (e.deltaY < 0 ? 3 : -3)) }, { passive: false })
  knob.addEventListener('keydown', (e) => {
    const step = { ArrowRight: 1, ArrowUp: 1, ArrowLeft: -1, ArrowDown: -1, PageUp: 17, PageDown: -17 }[e.key]
    if (step) { e.preventDefault(); setPos(pos + step) }
    if (e.key === 'Home') setPos(0)
    if (e.key === 'End') setPos(255)
  })
  const lab = register('morphlab', { scene: () => noteScene(params(), MORPH_NOTE), loudKey: () => 'morph ' + (pos >> 2) })
  function draw() {
    const w = pos - 128, r = row()
    const [seg, t] = fw.segment[pos], zone = ((w + 128) * 4) >> 8
    const b = share(t), pctB = Math.round(b * 100), pctA = 100 - pctB
    $('morph-mix').innerHTML = `<div class="bar"><span style="--c:${COL[seg]};flex:0 0 ${pctA}%"></span><span style="--c:${COL[seg + 1]};flex:0 0 ${pctB}%"></span></div>` +
      `<div class="legend2"><span>${'ABCD'[seg]} ${pctA}%</span><span>${pctB}% ${'ABCD'[seg + 1]}</span></div>`
    document.querySelectorAll('#morph-ticks li').forEach((li) => li.classList.toggle('on', +li.dataset.i === seg || +li.dataset.i === seg + 1))
    $('morph-where').textContent = pctA === 100 || pctB === 100
      ? tr(`Estás justo en la escena ${'ABCD'[pctB === 100 ? seg + 1 : seg]}: suena tal cual.`, `You are right on scene ${'ABCD'[pctB === 100 ? seg + 1 : seg]}: it sounds as it is.`)
      : tr(`Estás entre ${'ABCD'[seg]} y ${'ABCD'[seg + 1]}: cada parámetro toma ${pctA}% de ${'ABCD'[seg]} y ${pctB}% de ${'ABCD'[seg + 1]}. El algoritmo no se mezcla: salta.`, `You are between ${'ABCD'[seg]} and ${'ABCD'[seg + 1]}: each parameter takes ${pctA}% of ${'ABCD'[seg]} and ${pctB}% of ${'ABCD'[seg + 1]}. The algorithm does not blend: it jumps.`)
    const scene = (i, k) => fw.table[SCENE_POS[i]][key(k)]
    const on = (i, k) => (JUMPS.has(k) ? i === zone : i === seg || i === seg + 1)
    let h = '<thead><tr><th></th>' + SHOW.map(([k, label]) => `<th>${label}${JUMPS.has(k) ? `<br><span class="jump">${tr('salta', 'jumps')}</span>` : ''}</th>`).join('') + '</tr></thead><tbody>'
    for (let i = 0; i < 4; i++)
      h += `<tr><td><i class="dot" style="--c:${COL[i]}"></i> ${'ABCD'[i]}</td>` + SHOW.map(([k]) => `<td class="${on(i, k) ? 'on' : ''}" style="--c:${COL[i]}">${cell(k, scene(i, k))}</td>`).join('') + '</tr>'
    h += `<tr class="now"><td>${tr('ahora', 'now')}</td>` + SHOW.map(([k]) => `<td>${cell(k, r[key(k)])}</td>`).join('') + '</tr>'
    $('morph-tbl').innerHTML = h + '</tbody>'
    const wv = snapshot(lab.scene(), 0.3, 4 * PERIOD); drawWave($('morph-wave'), wv); drawSpectrum($('morph-spec'), wv, 4)
    update(lab)
  }
  $('morph-play').addEventListener('click', () => toggleSound($('morph-play'), lab))
  REDRAW.push(draw)
  drawKnob()
  draw()
})()

export { BRIGHT_OPS, MORPH_NOTE, morphParams }
