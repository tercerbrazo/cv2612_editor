import { toggleSound } from './audio.js'
import { css, fillLines, fitCanvas, MIN_TEXT_PX, REDRAW, reserveText, wrapLines } from './draw.js'
import { fwData } from './fw.js'
import { bipolarKnob } from './knob.js'
import { MOD } from './mod-engine.js'
import { morphParams } from './morph.js'

// X/Y/Z lab: an LFO into X, the X attenuverter, the PATCH knob and the axis mode, on the firmware's mix (MOD)
;(() => {
  const box = document.getElementById('modlab'); if (!box) return
  if (!morphParams) throw new Error('X/Y/Z lab: morphParams is unset: the page lacks #morphlab')
  const fw = fwData().morph
  const $ = (id) => document.getElementById(id)
  const COL = fw.colors, SCENE_T = [-128, -43, 42, 127] // where A..D sit on the -128..127 travel
  const FB_MAX = 7
  let patched = true, mode = 'PATCH_CV', hz = 0.5, att = 48, w = -43, phase = 0, bind = 'bright', step = 1, zOn = false, zPhase = 0
  const Z_SAY = ['Z: sin cable ni asignaciones en este paso', 'Z: un LFO lento (0,13 Hz) · trimmer Z al máximo · MORPH · todo lo demás asignado']
  const Z_HZ = 0.13, Z_ATT = 127 // step 4: a slow LFO into Z, full depth, MORPH, everything else bound to it
  // the firmware's enum names stay as keys; the reader sees the ladder of how much the CV rules
  const LABEL = { PATCH_CV: 'PATCH+CV', MORPH: 'MORPH', OVERRIDE: 'OVERRIDE' }
  const SAY = {
    PATCH_CV: 'PATCH+CV: es como si el CV moviera la perilla un poquito, alrededor de donde la dejaste; cuánto, lo dice el trimmer X (al doble, y se recorta en A y en D). Sólo para lo asignado a X: lo demás queda donde está la perilla. Es el modo de fábrica.',
    MORPH: 'MORPH: es como si el CV agarrara la perilla y la llevara de punta a punta, de A a D; dónde la dejaste no importa. Sólo para lo asignado a X: lo demás queda donde está la perilla. Con todo asignado, el CV recorre las cuatro escenas enteras.',
    OVERRIDE: 'OVERRIDE: la perilla y las escenas quedan anuladas; el CV fija el valor directo, de 0 al máximo. En el ejemplo, lo asignado es el feedback (0 a 7). Lo demás queda donde está la perilla.',
  }
  const BIND = { none: 'nada', bright: 'el brillo', all: 'todo' } // in OVERRIDE, anything bound is the feedback
  const STEPS = [
    { label: 'Nada asignado', say: 'Sin nada asignado, la perilla PATCH (la verde) mueve el sonido entero y el LFO en X no hace nada: así viene un módulo recién flasheado. Girá la perilla PATCH.',
      set: { bind: 'none', mode: 'PATCH_CV', patched: true, att: 48, w: -43, zOn: false } },
    { label: 'Un parámetro', say: 'Asignás el brillo a X. El LFO mueve sólo el brillo, un poquito alrededor de la perilla PATCH, y todo lo demás sigue en B. Girá el trimmer X: más o menos movimiento.',
      set: { bind: 'bright', mode: 'PATCH_CV', patched: true, att: 30, w: -43, zOn: false } },
    { label: 'El modo', say: 'Con todo asignado y el modo en MORPH, el CV lleva el sonido entero de A a D sin mirar la perilla. OVERRIDE, para usos avanzados, anula perilla y escenas.',
      set: { bind: 'all', mode: 'MORPH', patched: true, att: 127, w: -43, zOn: false } },
    { label: 'Un segundo eje', say: 'Cada eje tiene su trimmer, su modo y lo suyo asignado. Acá X mueve el brillo en PATCH+CV y un LFO lento en Z lleva todo lo demás de A a D en MORPH. Si algo estuviera en dos ejes, manda X, después Y, después Z.',
      set: { bind: 'bright', mode: 'PATCH_CV', patched: true, att: 30, w: -43, zOn: true } },
  ]
  let applying = false
  function goStep(n) {
    applying = true
    step = n; const c = STEPS[n - 1].set
    bind = c.bind; mode = c.mode; patched = c.patched; zOn = c.zOn
    kAtt.set(c.att); kW.set(c.w)
    applying = false
    hist.length = 0; histZ.length = 0
    for (let i = N - 1; i >= 0; i--) { hist.push(chain(phase - (2 * Math.PI * hz * i) / 60)); histZ.push(zChain(zPhase - (2 * Math.PI * Z_HZ * i) / 60)) }
    show()
  }
  // a control touched by hand leaves the step: its text no longer describes the lab
  const touched = () => { if (!applying) step = 0 }
  // controls
  $('mod-tabs').innerHTML = Object.keys(SAY).map((m) => `<button type="button" role="radio" data-m="${m}">${LABEL[m]}${m === 'OVERRIDE' ? '<small>avanzado</small>' : ''}</button>`).join('')
  $('mod-tabs').addEventListener('click', (e) => { const b = e.target.closest('button'); if (b) { mode = b.dataset.m; if (mode === 'OVERRIDE' && bind === 'all') bind = 'bright'; touched(); show() } })
  $('mod-bind').innerHTML = Object.entries(BIND).map(([k, v]) => `<button type="button" role="radio" data-b="${k}">${v}</button>`).join('')
  $('mod-bind').addEventListener('click', (e) => { const b = e.target.closest('button'); if (b && !b.disabled) { bind = b.dataset.b; touched(); show() } })
  $('mod-cable').addEventListener('click', () => { patched = !patched; touched(); show() })
  $('mod-rate').addEventListener('input', (e) => { hz = +e.target.value; touched(); show() })
  const kAtt = bipolarKnob($('mod-att').querySelector('svg'), (v) => { att = v; touched(); show() })
  const kW = bipolarKnob($('mod-w').querySelector('svg'), (v) => { w = v; touched(); show() }, { scenes: COL })
  kAtt.set(att); kW.set(w)
  $('mod-steps').innerHTML = STEPS.map((st, i) => `<button type="button" role="radio" data-s="${i + 1}"><b>${i + 1}</b>${st.label}</button>`).join('')
  $('mod-steps').addEventListener('click', (e) => { const b = e.target.closest('button'); if (b) goStep(+b.dataset.s) })
  // the chain, sample by sample: CV in -> attenuverter -> mode -> knob position (or the parameter, in OVERRIDE)
  const cvAt = (ph) => Math.round(127.5 + 127.5 * Math.sin(ph)) // a +-5 V sine on a calibrated input: 0..255
  function chain(ph) {
    const cv = cvAt(ph), x = MOD.calculateMod(!patched, cv, MOD.deadband(att))
    if (mode === 'OVERRIDE') return { cv, x, pos: w + 128, fb: MOD.absoluteValue(x, FB_MAX) }
    const t = mode === 'PATCH_CV' ? MOD.linkedT(x, w) : x
    return { cv, x, t, pos: t + 128 }
  }
  const zChain = (ph) => ({ pos: MOD.calculateMod(false, cvAt(ph), MOD.deadband(Z_ATT)) + 128 }) // MORPH: the axis is the position
  const N = 240, hist = [], histZ = []
  // sound: the four scenes of the morph lab, at the position the chain lands on
  // X bound to the brightness only (the modulators' levels); everything else stays where the knob is
  const lab = { node: null, params: () => {
    const c = chain(phase), base = zOn ? zChain(zPhase).pos : w + 128 // where the unbound-to-X parameters sit
    if (bind === 'none') return morphParams(base)
    if (c.fb !== undefined) { const P = morphParams(base); P.fb = c.fb; return P }
    return bind === 'all' ? morphParams(c.pos) : morphParams(base, c.pos)
  } }
  $('mod-play').addEventListener('click', () => toggleSound($('mod-play'), lab))
  const cv = $('mod-plot')
  const xOf = (pos, L, Wd) => L + (pos / 255) * Wd
  // what the LFO sweeps in one cycle, before and after the clip
  function sweep() {
    let lo = 1e9, hi = -1e9, rawLo = 1e9, rawHi = -1e9
    for (let k = 0; k < 64; k++) {
      const c = chain((k / 64) * 2 * Math.PI)
      const raw = mode === 'PATCH_CV' ? 2 * c.x + w : c.x
      const v = mode === 'OVERRIDE' ? c.fb : c.pos
      lo = Math.min(lo, v); hi = Math.max(hi, v); rawLo = Math.min(rawLo, raw + 128); rawHi = Math.max(rawHi, raw + 128)
    }
    return { lo, hi, clipLo: mode !== 'OVERRIDE' && rawLo < 0, clipHi: mode !== 'OVERRIDE' && rawHi > 255 }
  }
  const text1 = (zOn, bind) => zOn ? 'Asignado a Z, todo lo demás: un LFO lento lo lleva de A a D (MORPH)' : bind === 'all' ? 'Lo que no está asignado: nada, todo está en X' : bind === 'none' ? 'Todos los parámetros: siguen a la perilla' : 'Todo lo demás (algoritmo, envolventes, afinación): sigue a la perilla'
  const text2 = (bind, mode, noMods) => bind === 'none' ? 'Asignado a X: nada. El CV no mueve ningún parámetro' : mode === 'OVERRIDE' ? 'Asignado a X, el feedback: el CV fija su valor' : 'Asignado a X, ' + BIND[bind] + (mode === 'MORPH' ? ': el CV lleva la perilla de punta a punta' : ': la perilla, movida un poquito por el CV') + (noMods ? ' (esta escena no tiene moduladoras: no se oye)' : '')
  // each label wraps to the plot's width; the lanes leave room for its longest version, so the frame never jumps
  const LH = MIN_TEXT_PX + 4
  function lanes(ctx, Wd) {
    const most = (texts) => Math.max(...texts.map((t) => wrapLines(ctx, t, Wd).length))
    const binds = Object.keys(BIND), n1 = most([true, false].flatMap((z) => binds.map((b) => text1(z, b))))
    const n2 = most(binds.flatMap((b) => Object.keys(LABEL).flatMap((m) => [text2(b, m, false), text2(b, m, true)])))
    const lane1 = 58 + n1 * LH, lane2 = lane1 + 78 + n2 * LH
    return { lane1, lane2, height: lane2 + 40 }
  }
  function plot() {
    const font = getComputedStyle(document.body), F = (wgt, px) => `${wgt} ${px}px ${font.getPropertyValue('--f-body')}`
    const L = 22, Wd = cv.clientWidth - 44, probe = cv.getContext('2d')
    probe.font = F(600, MIN_TEXT_PX)
    const { lane1, lane2, height } = lanes(probe, Wd)
    if (Math.abs(cv.clientHeight - height) > 1) cv.style.height = `${height}px`
    const dpr = fitCanvas(cv), ctx = cv.getContext('2d'), W = cv.width / dpr, H = cv.height / dpr
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0); ctx.clearRect(0, 0, W, H)
    const BH = 16, kx = xOf(w + 128, L, Wd), cur = hist[hist.length - 1], sw = sweep()
    // scene track (both lanes), letters on top
    const bar = (y, faded) => {
      const g = ctx.createLinearGradient(L, 0, L + Wd, 0)
      COL.forEach((c, i) => g.addColorStop(i / 3, c))
      ctx.globalAlpha = faded ? 0.12 : 0.32; ctx.fillStyle = g; ctx.beginPath(); ctx.roundRect(L, y - BH / 2, Wd, BH, 8); ctx.fill(); ctx.globalAlpha = 1
    }
    bar(lane1)
    ;[0, 85, 170, 255].forEach((p, i) => {
      const x = xOf(p, L, Wd)
      ctx.fillStyle = COL[i]; ctx.strokeStyle = '#141614'; ctx.beginPath(); ctx.arc(x, 28, 6, 0, 7); ctx.fill(); ctx.stroke()
      ctx.fillStyle = '#141614'; ctx.font = F(700, 13); ctx.textAlign = 'center'; ctx.fillText('ABCD'[i], x, 16)
    })
    ctx.textAlign = 'left'; ctx.fillStyle = '#5b605a'; ctx.font = F(600, MIN_TEXT_PX)
    fillLines(ctx, wrapLines(ctx, text1(zOn, bind), Wd), L, lane1 - 16, LH)
    const noMods = !zOn && bind === 'bright' && mode !== 'OVERRIDE' && morphParams(w + 128).lvl.every((v) => v === 0) && morphParams(w + 128).gain.filter((g) => g > 0).length === 4
    ctx.fillStyle = bind === 'none' ? '#8a8f89' : '#141614'
    fillLines(ctx, wrapLines(ctx, text2(bind, mode, noMods), Wd), L, lane2 - 16, LH)
    // the knob, on the lane that follows it (in step 4 Z owns that lane: its dot, the knob faded)
    ctx.globalAlpha = zOn ? 0.35 : 1
    ctx.strokeStyle = '#141614'; ctx.lineWidth = 3; ctx.fillStyle = '#f3f4f1'; ctx.beginPath(); ctx.arc(kx, lane1, 9, 0, 7); ctx.fill(); ctx.stroke(); ctx.lineWidth = 1
    ctx.font = F(600, MIN_TEXT_PX); ctx.textAlign = 'center'; ctx.fillStyle = '#141614'; ctx.fillText(zOn ? 'perilla (acá no cuenta)' : 'perilla', kx, lane1 + 24)
    ctx.globalAlpha = 1
    if (zOn) {
      histZ.slice(-36).forEach((z, i, a) => { ctx.globalAlpha = (i / a.length) * 0.45; ctx.fillStyle = css('--ax-z'); ctx.beginPath(); ctx.arc(xOf(z.pos, L, Wd), lane1, 4, 0, 7); ctx.fill() })
      ctx.globalAlpha = 1
      const z = histZ[histZ.length - 1]
      if (z) { ctx.fillStyle = css('--ax-z'); ctx.beginPath(); ctx.arc(xOf(z.pos, L, Wd), lane1, 9, 0, 7); ctx.fill(); ctx.fillStyle = '#f3f4f1'; ctx.beginPath(); ctx.arc(xOf(z.pos, L, Wd), lane1, 3, 0, 7); ctx.fill() }
    }
    if (mode === 'OVERRIDE') {
      // the parameter's own range replaces the scenes
      ctx.fillStyle = '#d8dbd6'; ctx.beginPath(); ctx.roundRect(L, lane2 - BH / 2, Wd, BH, 8); ctx.fill()
      ctx.font = F(600, MIN_TEXT_PX); ctx.fillStyle = '#5b605a'
      for (let k = 0; k <= FB_MAX; k++) ctx.fillText(k, L + (k / FB_MAX) * Wd, lane2 + 26)
    } else bar(lane2, false)
    if (bind === 'none') { ctx.textAlign = 'left'; return }
    const at = (c) => (mode === 'OVERRIDE' ? L + (c.fb / FB_MAX) * Wd : xOf(c.pos, L, Wd))
    const rangeX = mode === 'OVERRIDE' ? [L + (sw.lo / FB_MAX) * Wd, L + (sw.hi / FB_MAX) * Wd] : [xOf(sw.lo, L, Wd), xOf(sw.hi, L, Wd)]
    // what the CV sweeps: a band; the part lost to the clip, hatched at the end it hits
    ctx.fillStyle = '#14161426'; ctx.fillRect(rangeX[0], lane2 - BH / 2 - 5, Math.max(2, rangeX[1] - rangeX[0]), BH + 10)
    const hatch = (x0, dir) => { ctx.strokeStyle = css('--err'); ctx.lineWidth = 2; for (let k = 0; k < 4; k++) { const x = x0 + dir * k * 5; ctx.beginPath(); ctx.moveTo(x, lane2 - 12); ctx.lineTo(x + dir * 6, lane2 + 12); ctx.stroke() } ctx.lineWidth = 1; ctx.fillStyle = css('--err'); ctx.font = F(700, MIN_TEXT_PX); ctx.textAlign = dir > 0 ? 'right' : 'left'; ctx.fillText('recorta', x0 + (dir > 0 ? -6 : 6), lane2 + 26) }
    if (sw.clipLo) hatch(L - 2, -1)
    if (sw.clipHi) hatch(L + Wd + 2, 1)
    // in PATCH+CV the knob is the centre: a dashed drop to the lower lane, an arrow to the dot
    if (mode === 'PATCH_CV') {
      ctx.setLineDash([4, 4]); ctx.strokeStyle = '#141614'; ctx.beginPath(); ctx.moveTo(kx, lane1 + 10); ctx.lineTo(kx, lane2 + 12); ctx.stroke(); ctx.setLineDash([])
      if (cur && Math.abs(at(cur) - kx) > 12) {
        const x1 = at(cur) + (at(cur) > kx ? -11 : 11), d = Math.sign(x1 - kx)
        ctx.strokeStyle = '#141614'; ctx.lineWidth = 2; ctx.beginPath(); ctx.moveTo(kx, lane2); ctx.lineTo(x1, lane2); ctx.stroke()
        ctx.fillStyle = '#141614'; ctx.beginPath(); ctx.moveTo(x1, lane2); ctx.lineTo(x1 - d * 8, lane2 - 5); ctx.lineTo(x1 - d * 8, lane2 + 5); ctx.fill(); ctx.lineWidth = 1
      }
    }
    // trail, then the dot
    hist.slice(-36).forEach((c, i, a) => { ctx.globalAlpha = (i / a.length) * 0.45; ctx.fillStyle = css('--ax-x'); ctx.beginPath(); ctx.arc(at(c), lane2, 4, 0, 7); ctx.fill() })
    ctx.globalAlpha = 1
    if (cur) { ctx.fillStyle = css('--ax-x'); ctx.beginPath(); ctx.arc(at(cur), lane2, 9, 0, 7); ctx.fill(); ctx.fillStyle = '#f3f4f1'; ctx.beginPath(); ctx.arc(at(cur), lane2, 3, 0, 7); ctx.fill() }
    ctx.textAlign = 'left'
  }
  function readout() {
    const c = hist[hist.length - 1]; if (!c) return
    const volts = ((c.cv - 127.5) / 127.5) * 5, a = MOD.deadband(att), sg = (v) => (v > 0 ? '+' : v < 0 ? '−' : '') + Math.abs(v)
    const base = 'ABCD'[Math.min(3, Math.round((w + 128) / 85))]
    let mix, where
    if (mode === 'OVERRIDE') { mix = `<small>OVERRIDE</small><b>${sg(c.x)}</b><i>→ 0…${FB_MAX}</i>`; where = `<small>asignados</small><b>fb ${c.fb}</b><i>de ${FB_MAX}</i>` }
    else {
      mix = mode === 'PATCH_CV' ? `<small>PATCH+CV</small><b>${base} ${sg(2 * c.x)}</b><i>${2 * c.x + w > 127 || 2 * c.x + w < -128 ? 'recortado en ' + (2 * c.x + w > 0 ? 'D' : 'A') : 'perilla + 2 × CV'}</i>` : `<small>MORPH</small><b>${sg(c.x)}</b><i>la perilla no cuenta</i>`
      const [seg, tt] = fw.segment[c.pos], share = tt <= -127 ? 0 : tt >= 127 ? 1 : (tt + 128) / 256
      where = `<small>asignados</small><b><span style="color:${COL[seg]}">${'ABCD'[seg]}</span> ${Math.round((1 - share) * 100)}% · <span style="color:${COL[seg + 1]}">${'ABCD'[seg + 1]}</span> ${Math.round(share * 100)}%</b><i>cuánto de cada escena</i>`
    }
    $('mod-read').innerHTML =
      `<div class="c${patched ? '' : ' off'}"><small>CV en X</small><b>${patched ? (volts >= 0 ? '+' : '−') + Math.abs(volts).toFixed(1) + ' V' : 'sin cable'}</b><i>${patched ? 'LFO ' + hz.toFixed(2) + ' Hz' : ' '}</i></div>` +
      `<div class="c"><small>CV tras el trimmer X</small><b>${sg(c.x)}</b><i>${patched ? (a ? (a > 0 ? 'escala ×' : 'invierte ×') + (Math.abs(a) / 128).toFixed(2) : 'anula el CV') : 'sin cable: valor fijo'}</i></div>` +
      (bind === 'none' ? `<div class="c off">${mix}</div><div class="c"><small>asignados</small><b>ninguno</b><i>el CV no llega a nada</i></div>` : `<div class="c">${mix}</div><div class="c">${where}</div>`)
  }
  function show() {
    $('mod-tabs').querySelectorAll('button').forEach((b) => b.setAttribute('aria-checked', b.dataset.m === mode))
    $('mod-cable').setAttribute('aria-pressed', patched)
    $('mod-cable').textContent = patched ? 'Cable en X: LFO ±5 V' : 'Sin cable en X'
    $('mod-rate').disabled = !patched
    $('mod-rate-out').textContent = hz.toFixed(2) + ' Hz'
    const a = MOD.deadband(att)
    $('mod-att').querySelector('output').textContent = patched ? (a === 0 ? 'anula el CV' : a > 0 ? 'escala ×' + (a / 128).toFixed(2) : 'invierte ×' + (-a / 128).toFixed(2)) : a === 0 ? 'al centro: 0' : 'fijo en ' + (a > 0 ? '+' : '') + a
    const bi = Math.min(3, Math.round((w + 128) / 85)), base = 'ABCD'[bi]
    const knobIdle = bind === 'all' && mode !== 'PATCH_CV'
    $('mod-w').querySelector('output').textContent = knobIdle ? 'no cuenta' : bind === 'none' ? 'todo en ' + base : mode !== 'PATCH_CV' ? 'lo demás en ' + base : 'en ' + base + ' + el CV'
    $('mod-w').classList.toggle('idle', knobIdle)
    $('mod-bind').querySelectorAll('button').forEach((b) => b.setAttribute('aria-checked', b.dataset.b === bind))
    $('mod-state').innerHTML = `Perilla PATCH en <b style="color:${COL[bi]}">${base}</b> (${fw.scenes[bi]}) · X: <b>${bind === 'bright' && mode === 'OVERRIDE' ? 'el feedback' : BIND[bind]}</b> en ${LABEL[mode]}` + (zOn ? ' · Z: <b>lo demás</b>, MORPH' : '')
    $('mod-steps').querySelectorAll('button').forEach((b) => b.setAttribute('aria-checked', +b.dataset.s === step))
    $('mod-step-say').textContent = step ? STEPS[step - 1].say : 'Lo cambiaste a mano: el laboratorio es tuyo. Tocá un paso para volver al ejemplo.'
    $('mod-bind').querySelectorAll('button').forEach((b) => {
      b.textContent = mode === 'OVERRIDE' && b.dataset.b === 'bright' ? 'el feedback' : BIND[b.dataset.b]
      b.disabled = mode === 'OVERRIDE' && b.dataset.b === 'all'
    })
    $('mod-z').textContent = zOn ? Z_SAY[1] : Z_SAY[0]
    $('mod-z').classList.toggle('idle', !zOn)
    $('mod-say').textContent = SAY[mode]
  }
  // run while on screen or sounding; the chain is sampled at 60 Hz
  let last = 0, visible = false
  new IntersectionObserver((es) => { visible = es[0].isIntersecting; if (visible) requestAnimationFrame(tick) }).observe(box)
  function tick(now) {
    const dt = last ? Math.min(0.1, (now - last) / 1000) : 0; last = now
    if (patched) phase = (phase + 2 * Math.PI * hz * dt) % (2 * Math.PI)
    hist.push(chain(phase)); if (hist.length > N) hist.shift()
    zPhase = (zPhase + 2 * Math.PI * Z_HZ * dt) % (2 * Math.PI); histZ.push(zChain(zPhase)); if (histZ.length > N) histZ.shift()
    plot(); readout()
    lab.node?.port.postMessage(lab.params())
    if (visible || lab.node) requestAnimationFrame(tick); else last = 0
  }
  const reserve = () => { reserveText($('mod-z'), Z_SAY); reserveText($('mod-say'), Object.values(SAY)); reserveText($('mod-step-say'), [...STEPS.map((st) => st.say), 'Lo cambiaste a mano: el laboratorio es tuyo. Tocá un paso para volver al ejemplo.']) }
  REDRAW.push(() => { reserve(); plot() })
  reserve(); goStep(1)
  for (let i = N - 1; i >= 0; i--) { hist.push(chain(phase - (2 * Math.PI * hz * i) / 60)); histZ.push(zChain(zPhase - (2 * Math.PI * Z_HZ * i) / 60)) }
  plot(); readout()
})()
