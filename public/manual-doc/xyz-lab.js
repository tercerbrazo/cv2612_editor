import { tr } from './lang.js'
import { list, num } from './num.js'
import { isSounding, register, toggleSound, update } from './audio.js'
import { css, cssColor, fillLines, fitCanvas, MIN_TEXT_PX, REDRAW, reserveText, wrapLines } from './draw.js'
import { fwData, nearestScene, scenePositions } from './fw.js'
import { bipolarKnob } from './knob.js'
import { makeMod } from './mod-engine.js'
import { BRIGHT_OPS, MORPH_NOTE, morphParams } from './morph.js'
import { noteScene, SLOT_OF_OP } from './opn2.js'

// X/Y/Z lab: an LFO into X, the X attenuverter, the PATCH knob and the axis mode, on the firmware's mix (MOD)
;(() => {
  const box = document.getElementById('modlab'); if (!box) return
  if (!morphParams) throw new Error('X/Y/Z lab: morphParams is unset: the page lacks #morphlab')
  const FW = fwData(), fw = FW.morph, MOD = makeMod(FW.modfacts)
  const $ = (id) => document.getElementById(id)
  const COL = fw.colors, SCENE_POS = scenePositions(fw.segment) // where A..D sound pure, 0..255
  const FB_MAX = MOD.facts.fb_max, [CV_LO, CV_HI] = MOD.facts.cv_span
  const ALG_AT = (pos) => fw.zone[pos] // the algorithm (like RS and AM) jumps by quarters instead of blending
  if (!fw.jumps?.includes('al') || !fw.zone) throw new Error('X/Y/Z lab: #fw-data morph lacks zone/jumps: run gen_manual_data.py --inject')
  const near = (pos) => 'ABCD'[nearestScene(pos, SCENE_POS)]
  const FS = '\u2007' // figure space: pads numbers to a fixed width
  const pad = (s, n) => FS.repeat(Math.max(0, n - s.length)) + s
  const sg = (v) => (v > 0 ? '+' : v < 0 ? '−' : '') + Math.abs(v)
  const sw4 = (v) => pad(sg(v), 4)
  // at the rail the gain is 127/128: shown as ×1
  const gain = (a) => (a === 0 ? tr('anula el CV', 'cancels the CV') : (a > 0 ? tr('ganancia ×', 'gain ×') : tr('invierte ×', 'inverts ×')) + (a === 127 || a === -128 ? tr('1 (máx.)', '1 (max.)') : num(Math.abs(a) / 128, 2)))
  const sceneLine = (i, pct) => `<span class="l"><i class="sw" style="--c:${COL[i]}"></i>${'ABCD'[i]} ${pad(pct + '%', 4)}</span>`
  const cell = (cls, label, value, note) => `<div class="c${cls}"><small>${label}</small><b>${value}</b><i>${note}</i></div>`
  let patched = true, mode = 'PATCH_CV', hz = 0.5, att = 48, w = -43, phase = 0, bind = 'bright', step = 1, zOn = false, zPhase = 0
  const Z_HZ = 0.13, Z_ATT = 127 // step 4: a slow LFO into Z, full depth, MORPH, everything else bound to it
  // the firmware's enum names stay as keys; the reader sees the ladder of how much the CV rules
  const LABEL = { PATCH_CV: 'PATCH+CV', MORPH: 'MORPH', OVERRIDE: 'OVERRIDE' }
  const SAY = {
    PATCH_CV: tr('PATCH+CV (de fábrica): el CV mueve la perilla un poco alrededor de donde la dejaste; cuánto, lo dice el trimmer X (al doble, recortado en A y D). Sólo lo asignado a X: lo demás sigue a la perilla.', 'PATCH+CV (factory default): the CV moves the knob a little around where you left it; how much is set by the X trimmer (doubled, clipped at A and D). Only what is bound to X: the rest follows the knob.'),
    MORPH: tr('MORPH: el CV lleva la perilla de A a D; dónde la dejaste no importa. Sólo lo asignado a X: lo demás sigue a la perilla. Con todo asignado, el CV recorre las cuatro escenas.', 'MORPH: the CV takes the knob from A to D; where you left it does not matter. Only what is bound to X: the rest follows the knob. With everything bound, the CV sweeps the four scenes.'),
    OVERRIDE: tr(`OVERRIDE: perilla y escenas anuladas; el CV fija el valor directo, de 0 al máximo (el algoritmo, RS y AM no: siguen saltando de escena por cuartos). Acá lo asignado es el feedback (0 a ${FB_MAX}); lo demás sigue a la perilla.`, `OVERRIDE: knob and scenes cancelled; the CV sets the value directly, from 0 to maximum (not the algorithm, RS and AM: they still jump from scene to scene by quarters). Here what is bound is the feedback (0 to ${FB_MAX}); the rest follows the knob.`),
  }
  const BIND = { none: tr('nada', 'nothing'), bright: tr('el brillo', 'the brightness'), all: tr('todo', 'everything') } // in OVERRIDE, anything bound is the feedback
  const STEPS = [
    { label: tr('Nada asignado', 'Nothing bound'), say: tr('Nada asignado, como en un módulo recién flasheado: la perilla PATCH (la verde) mueve todo y el LFO en X no hace nada. Girá la perilla PATCH.', 'Nothing bound, as on a freshly flashed module: the PATCH knob (the green one) moves everything and the LFO on X does nothing. Turn the PATCH knob.'),
      set: { bind: 'none', mode: 'PATCH_CV', patched: true, att: 48, w: -43, zOn: false } },
    { label: tr('Un parámetro', 'One parameter'), say: tr('El brillo, asignado a X: el LFO mueve sólo el brillo, alrededor de la perilla PATCH; lo demás sigue en B. El trimmer X da más o menos movimiento.', 'The brightness, bound to X: the LFO moves only the brightness, around the PATCH knob; the rest stays on B. The X trimmer gives more or less movement.'),
      set: { bind: 'bright', mode: 'PATCH_CV', patched: true, att: 30, w: -43, zOn: false } },
    { label: tr('El modo', 'The mode'), say: tr('Todo asignado, en MORPH: el CV lleva el sonido de A a D sin mirar la perilla. OVERRIDE (avanzado) anula perilla y escenas.', 'Everything bound, in MORPH: the CV takes the sound from A to D regardless of the knob. OVERRIDE (advanced) cancels knob and scenes.'),
      set: { bind: 'all', mode: 'MORPH', patched: true, att: 127, w: -43, zOn: false } },
    { label: tr('Un segundo eje', 'A second axis'), say: tr('Cada eje tiene su trimmer, su modo y sus asignaciones. Acá X mueve el brillo (PATCH+CV) y un LFO lento en Z lleva lo demás de A a D (MORPH).', 'Each axis has its own trimmer, mode and bindings. Here X moves the brightness (PATCH+CV) and a slow LFO on Z takes the rest from A to D (MORPH).'),
      set: { bind: 'bright', mode: 'PATCH_CV', patched: true, att: 30, w: -43, zOn: true } },
  ]
  const Z_STEP = STEPS.findIndex((st) => st.set.zOn) + 1
  const Z_SAY = [
    tr(`De fondo, Z: quieto; entra en el paso ${Z_STEP}`, `In the background, Z: still; it comes in at step ${Z_STEP}`),
    tr(`De fondo, Z (paso ${Z_STEP}): un LFO lento (${num(Z_HZ, 2)} Hz) · trimmer Z al máximo · MORPH · todo lo demás asignado`, `In the background, Z (step ${Z_STEP}): a slow LFO (${num(Z_HZ, 2)} Hz) · Z trimmer at maximum · MORPH · everything else bound`),
  ]
  let applying = false
  function goStep(n) {
    applying = true
    step = n; const c = STEPS[n - 1].set
    bind = c.bind; mode = c.mode; patched = c.patched; zOn = c.zOn
    kAtt.set(c.att); kW.set(c.w)
    applying = false
    refill()
    show()
  }
  // a control touched by hand leaves the step: its text no longer describes the lab
  const touched = () => { if (!applying) step = 0 }
  // controls
  $('mod-tabs').innerHTML = Object.keys(SAY).map((m) => `<button type="button" role="radio" data-m="${m}">${LABEL[m]}${m === 'OVERRIDE' ? `<small>${tr('avanzado', 'advanced')}</small>` : ''}</button>`).join('')
  $('mod-tabs').addEventListener('click', (e) => { const b = e.target.closest('button'); if (b) { mode = b.dataset.m; if (mode === 'OVERRIDE' && bind === 'all') bind = 'bright'; touched(); show() } })
  // both labels share one grid cell, so OVERRIDE's longer one can't change the row's height
  const BIND_OVR = { bright: tr('el feedback', 'the feedback') }
  $('mod-bind').innerHTML = Object.entries(BIND).map(([k, v]) => `<button type="button" role="radio" data-b="${k}"><span>${v}</span>${BIND_OVR[k] ? `<span>${BIND_OVR[k]}</span>` : ''}</button>`).join('')
  $('mod-bind').addEventListener('click', (e) => { const b = e.target.closest('button'); if (b && !b.disabled) { bind = b.dataset.b; touched(); show() } })
  $('mod-cable').addEventListener('click', () => { patched = !patched; touched(); show() })
  $('mod-rate').addEventListener('input', (e) => { hz = +e.target.value; touched(); show() })
  const kAtt = bipolarKnob($('mod-att').querySelector('svg'), (v) => { att = v; touched(); show() })
  const kW = bipolarKnob($('mod-w').querySelector('svg'), (v) => { w = v; touched(); show() }, { scenes: COL, sceneAt: SCENE_POS.map((p) => p - 128) })
  kAtt.set(att); kW.set(w)
  $('mod-steps').innerHTML = STEPS.map((st, i) => `<button type="button" role="radio" data-s="${i + 1}"><b>${i + 1}</b>${st.label}</button>`).join('')
  $('mod-steps').addEventListener('click', (e) => { const b = e.target.closest('button'); if (b) goStep(+b.dataset.s) })
  // the chain, sample by sample: CV in -> attenuverter -> mode -> knob position (or the parameter, in OVERRIDE)
  // a +-5 V sine read by the ADC (0..1023 over the calibrated span), then mapped to 0..255 as the firmware does
  const cvAt = (ph) => MOD.cvOf(Math.round(CV_LO + ((CV_HI - CV_LO) * (1 + Math.sin(ph))) / 2))
  function chain(ph) {
    const cv = cvAt(ph), volts = 5 * Math.sin(ph), x = MOD.calculateMod(!patched, cv, MOD.trimmer(att))
    if (mode === 'OVERRIDE') return { cv, volts, x, pos: w + 128, fb: MOD.absoluteValue(x, FB_MAX) }
    const t = mode === 'PATCH_CV' ? MOD.linkedT(x, w) : x
    return { cv, volts, x, t, pos: t + 128 }
  }
  const zChain = (ph) => ({ pos: MOD.calculateMod(false, cvAt(ph), MOD.trimmer(Z_ATT)) + 128 }) // MORPH: the axis is the position
  const N = 240, hist = [], histZ = []
  const stamp = (c, ts) => ((c.ts = ts), c)
  function refill() {
    const t0 = performance.now() / 1000
    hist.length = 0; histZ.length = 0
    for (let i = N - 1; i >= 0; i--) { hist.push(stamp(chain(phase - (2 * Math.PI * hz * i) / 60), t0 - i / 60)); histZ.push(stamp(zChain(zPhase - (2 * Math.PI * Z_HZ * i) / 60), t0 - i / 60)) }
  }
  // the last `secs` of a history: trails are timed, not counted in frames, so a 144 Hz screen draws the same trail
  const recent = (h, secs) => { const end = h.at(-1)?.ts ?? 0; return h.filter((c) => c.ts >= end - secs) }
  const trailSecs = (f) => Math.min(0.15, 0.25 / f) // at most a quarter cycle
  const FAST_HZ = 1 // above this the boxes show the sweep, not the instant value
  // sound: the four scenes of the morph lab, at the position the chain lands on
  // X bound to the brightness only (the modulators' levels); everything else stays where the knob is
  function instAt(ph, zph) {
    const c = chain(ph), base = zOn ? zChain(zph).pos : w + 128 // where the unbound-to-X parameters sit
    if (bind === 'none') return morphParams(base)
    if (c.fb !== undefined) { const P = morphParams(base); P.fb = c.fb; return P }
    return bind === 'all' ? morphParams(c.pos) : morphParams(base, c.pos)
  }
  // levelled over what the LFOs sweep, so the level holds still while they move
  const SWEEP_PHASES = [0, 1, 2, 3, 4, 5].map((k) => (k / 6) * 2 * Math.PI)
  const lab = register('modlab', {
    scene: () => noteScene(instAt(phase, zPhase), MORPH_NOTE),
    measure: () => SWEEP_PHASES.flatMap((ph, k) => (zOn ? SWEEP_PHASES.filter((_, j) => j % 2 === k % 2) : [zPhase]).map((zph) => noteScene(instAt(ph, zph), MORPH_NOTE))),
    loudKey: () => JSON.stringify(['xyz', patched, mode, att, w, bind, zOn]),
  })
  $('mod-play').addEventListener('click', () => toggleSound($('mod-play'), lab))
  const cv = $('mod-plot')
  const xOf = (pos, L, Wd) => L + (pos / 255) * Wd
  // what the LFO sweeps in one cycle, before and after the clip
  function sweep() {
    let lo = 1e9, hi = -1e9, rawLo = 1e9, rawHi = -1e9
    const r = { x: [1e9, -1e9], pos: [1e9, -1e9], fb: [1e9, -1e9] }
    for (let k = 0; k < 64; k++) {
      const c = chain((k / 64) * 2 * Math.PI)
      const raw = mode === 'PATCH_CV' ? 2 * c.x + w : c.x
      const v = mode === 'OVERRIDE' ? c.fb : c.pos
      lo = Math.min(lo, v); hi = Math.max(hi, v); rawLo = Math.min(rawLo, raw + 128); rawHi = Math.max(rawHi, raw + 128)
      for (const k2 of ['x', 'pos', 'fb']) if (c[k2] !== undefined) r[k2] = [Math.min(r[k2][0], c[k2]), Math.max(r[k2][1], c[k2])]
    }
    return { lo, hi, range: r, clipLo: mode !== 'OVERRIDE' && rawLo < 0, clipHi: mode !== 'OVERRIDE' && rawHi > 255 }
  }
  const text1 = (zOn, bind) => zOn ? tr('Asignado a Z, todo lo demás: un LFO lento lo lleva de A a D (MORPH)', 'Bound to Z, everything else: a slow LFO takes it from A to D (MORPH)') : bind === 'all' ? tr('Lo que no está asignado: nada, todo está en X', 'What is not bound: nothing, everything is on X') : bind === 'none' ? tr('Todos los parámetros: siguen a la perilla', 'All parameters: they follow the knob') : tr('Todo lo demás (algoritmo, envolventes, afinación): sigue a la perilla', 'Everything else (algorithm, envelopes, tuning): follows the knob')
  const BRIGHT_NAMES = list(BRIGHT_OPS.map((i) => SLOT_OF_OP[i]).sort())
  const text2 = (bind, mode) => bind === 'none' ? tr('Asignado a X: nada. El CV no mueve ningún parámetro', 'Bound to X: nothing. The CV moves no parameter') : mode === 'OVERRIDE' ? tr('Asignado a X, el feedback: el CV fija su valor', 'Bound to X, the feedback: the CV sets its value') : tr('Asignado a X, ', 'Bound to X, ') + (bind === 'bright' ? tr(`el brillo (tl de los operadores ${BRIGHT_NAMES}, las moduladoras de B)`, `the brightness (tl of operators ${BRIGHT_NAMES}, the modulators of B)`) : BIND[bind]) + (mode === 'MORPH' ? tr(': el CV lleva la perilla de punta a punta', ': the CV takes the knob from end to end') : tr(': la perilla, movida un poquito por el CV', ': the knob, nudged a little by the CV'))
  // each label wraps to the plot's width; the lanes leave room for its longest version, so the frame never jumps
  const LH = MIN_TEXT_PX + 4
  function lanes(ctx, Wd) {
    const most = (texts) => Math.max(...texts.map((t) => wrapLines(ctx, t, Wd).length))
    const binds = Object.keys(BIND), n1 = most([true, false].flatMap((z) => binds.map((b) => text1(z, b))))
    const n2 = most(binds.flatMap((b) => Object.keys(LABEL).map((m) => text2(b, m))))
    const lane1 = 58 + n1 * LH, lane2 = lane1 + 78 + n2 * LH
    return { lane1, lane2, height: lane2 + 40 }
  }
  // a fading line through the recent positions
  function trail(pts, x, y, color) {
    const ctx = cv.getContext('2d')
    ctx.strokeStyle = color; ctx.lineWidth = 4; ctx.lineCap = 'round'
    for (let i = 1; i < pts.length; i++) { ctx.globalAlpha = (i / pts.length) * 0.5; ctx.beginPath(); ctx.moveTo(x(pts[i - 1]), y); ctx.lineTo(x(pts[i]), y); ctx.stroke() }
    ctx.globalAlpha = 1; ctx.lineWidth = 1; ctx.lineCap = 'butt'
  }
  function plot() {
    const font = getComputedStyle(document.body), F = (wgt, px) => `${wgt} ${px}px ${font.getPropertyValue('--f-mono')}`
    const L = 22, Wd = cv.clientWidth - 44, probe = cv.getContext('2d')
    probe.font = F(700, MIN_TEXT_PX)
    const { lane1, lane2, height } = lanes(probe, Wd)
    if (Math.abs(cv.clientHeight - height) > 1) cv.style.height = `${height}px`
    const dpr = fitCanvas(cv), ctx = cv.getContext('2d'), W = cv.width / dpr, H = cv.height / dpr
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0); ctx.clearRect(0, 0, W, H)
    const FG = cssColor('--fg'), BG = cssColor('--bg'), MUTED = cssColor('--muted')
    const BH = 16, kx = xOf(w + 128, L, Wd), cur = hist[hist.length - 1], sw = sweep()
    // scene track (both lanes), letters on top
    const bar = (y, faded) => {
      const g = ctx.createLinearGradient(L, 0, L + Wd, 0)
      COL.forEach((c, i) => g.addColorStop(i / 3, c))
      ctx.globalAlpha = faded ? 0.12 : 0.32; ctx.fillStyle = g; ctx.beginPath(); ctx.roundRect(L, y - BH / 2, Wd, BH, 8); ctx.fill(); ctx.globalAlpha = 1
    }
    bar(lane1)
    SCENE_POS.forEach((p, i) => {
      const x = xOf(p, L, Wd)
      ctx.fillStyle = COL[i]; ctx.strokeStyle = BG; ctx.beginPath(); ctx.arc(x, 28, 6, 0, 7); ctx.fill(); ctx.stroke()
      ctx.fillStyle = FG; ctx.font = F(700, 13); ctx.textAlign = 'center'; ctx.fillText('ABCD'[i], x, 16)
    })
    ctx.textAlign = 'left'; ctx.fillStyle = MUTED; ctx.font = F(700, MIN_TEXT_PX)
    fillLines(ctx, wrapLines(ctx, text1(zOn, bind), Wd), L, lane1 - 16, LH)
    ctx.fillStyle = bind === 'none' ? MUTED : FG
    fillLines(ctx, wrapLines(ctx, text2(bind, mode), Wd), L, lane2 - 16, LH)
    // the knob, on the lane that follows it (in step 4 Z owns that lane: its dot, the knob faded)
    ctx.globalAlpha = zOn ? 0.35 : 1
    ctx.strokeStyle = FG; ctx.lineWidth = 3; ctx.fillStyle = BG; ctx.beginPath(); ctx.arc(kx, lane1, 9, 0, 7); ctx.fill(); ctx.stroke(); ctx.lineWidth = 1
    ctx.font = F(700, MIN_TEXT_PX); ctx.textAlign = 'center'; ctx.fillStyle = FG; ctx.fillText(zOn ? tr('perilla (acá no cuenta)', 'knob (does not count here)') : tr('perilla', 'knob'), kx, lane1 + 24)
    ctx.globalAlpha = 1
    if (zOn) {
      trail(recent(histZ, trailSecs(Z_HZ)), (z) => xOf(z.pos, L, Wd), lane1, cssColor('--ax-z'))
      ctx.globalAlpha = 1
      const z = histZ[histZ.length - 1]
      if (z) { ctx.fillStyle = cssColor('--ax-z'); ctx.beginPath(); ctx.arc(xOf(z.pos, L, Wd), lane1, 9, 0, 7); ctx.fill(); ctx.fillStyle = BG; ctx.beginPath(); ctx.arc(xOf(z.pos, L, Wd), lane1, 3, 0, 7); ctx.fill() }
    }
    if (mode === 'OVERRIDE') {
      // the parameter's own range replaces the scenes
      ctx.fillStyle = cssColor('--raise'); ctx.beginPath(); ctx.roundRect(L, lane2 - BH / 2, Wd, BH, 8); ctx.fill()
      ctx.font = F(700, MIN_TEXT_PX); ctx.fillStyle = MUTED
      for (let k = 0; k <= FB_MAX; k++) ctx.fillText(k, L + (k / FB_MAX) * Wd, lane2 + 26)
    } else bar(lane2, false)
    if (bind === 'none') { ctx.textAlign = 'left'; return }
    const at = (c) => (mode === 'OVERRIDE' ? L + (c.fb / FB_MAX) * Wd : xOf(c.pos, L, Wd))
    const rangeX = mode === 'OVERRIDE' ? [L + (sw.lo / FB_MAX) * Wd, L + (sw.hi / FB_MAX) * Wd] : [xOf(sw.lo, L, Wd), xOf(sw.hi, L, Wd)]
    // what the CV sweeps: a band; the part lost to the clip, hatched at the end it hits
    ctx.globalAlpha = hz > FAST_HZ && patched ? 0.45 : 0.25; ctx.fillStyle = FG; ctx.fillRect(rangeX[0], lane2 - BH / 2 - 5, Math.max(2, rangeX[1] - rangeX[0]), BH + 10); ctx.globalAlpha = 1
    const hatch = (x0, dir) => { ctx.strokeStyle = cssColor('--err'); ctx.lineWidth = 2; for (let k = 0; k < 4; k++) { const x = x0 + dir * k * 5; ctx.beginPath(); ctx.moveTo(x, lane2 - 12); ctx.lineTo(x + dir * 6, lane2 + 12); ctx.stroke() } ctx.lineWidth = 1; ctx.fillStyle = cssColor('--err'); ctx.font = F(700, MIN_TEXT_PX); ctx.textAlign = dir > 0 ? 'right' : 'left'; ctx.fillText(tr('recorta', 'clips'), x0 + (dir > 0 ? -6 : 6), lane2 + 26) }
    if (sw.clipLo) hatch(L - 2, -1)
    if (sw.clipHi) hatch(L + Wd + 2, 1)
    // in PATCH+CV the knob is the centre: a dashed drop to the lower lane, an arrow to the dot
    if (mode === 'PATCH_CV') {
      ctx.setLineDash([4, 4]); ctx.strokeStyle = FG; ctx.beginPath(); ctx.moveTo(kx, lane1 + 10); ctx.lineTo(kx, lane2 + 12); ctx.stroke(); ctx.setLineDash([])
      if (cur && Math.abs(at(cur) - kx) > 12) {
        const x1 = at(cur) + (at(cur) > kx ? -11 : 11), d = Math.sign(x1 - kx)
        ctx.strokeStyle = FG; ctx.lineWidth = 2; ctx.beginPath(); ctx.moveTo(kx, lane2); ctx.lineTo(x1, lane2); ctx.stroke()
        ctx.fillStyle = FG; ctx.beginPath(); ctx.moveTo(x1, lane2); ctx.lineTo(x1 - d * 8, lane2 - 5); ctx.lineTo(x1 - d * 8, lane2 + 5); ctx.fill(); ctx.lineWidth = 1
      }
    }
    // trail, then the dot
    trail(recent(hist, trailSecs(hz)), at, lane2, cssColor('--ax-x'))
    ctx.globalAlpha = 1
    if (cur) { ctx.fillStyle = cssColor('--ax-x'); ctx.beginPath(); ctx.arc(at(cur), lane2, 9, 0, 7); ctx.fill(); ctx.fillStyle = BG; ctx.beginPath(); ctx.arc(at(cur), lane2, 3, 0, 7); ctx.fill() }
    ctx.textAlign = 'left'
  }
  // the readout: fixed lines of padded figures, so the row never changes height; above FAST_HZ, the sweep
  function readout() {
    const c = hist[hist.length - 1]; if (!c) return
    const a = MOD.trimmer(att), base = near(w + 128), fast = patched && hz > FAST_HZ
    // fast: the ends of one whole cycle, computed, so the figures don't step with the frame they land on
    const S = sweep(), lo = (k) => S.range[k][0], hi = (k) => S.range[k][1]
    const clipAt = S.clipLo && S.clipHi ? tr('A y D', 'A and D') : S.clipLo ? 'A' : 'D'
    const cvBox = cell(patched ? '' : ' off', tr('CV en X', 'CV on X'), patched ? (fast ? tr('±5,0 V', '±5.0 V') : pad((c.volts >= 0 ? '+' : '−') + num(Math.abs(c.volts), 1), 4) + ' V') : tr('sin cable', 'no cable'), patched ? 'LFO ' + num(hz, 2) + ' Hz' : ' ')
    const xBox = cell('', tr('CV tras el trimmer X', 'CV after the X trimmer'), fast ? `${sw4(lo('x'))}…${sw4(hi('x'))}` : sw4(c.x), patched ? gain(a) : tr('sin cable: valor fijo', 'no cable: fixed value'))
    let mix, where
    if (mode === 'OVERRIDE') {
      mix = cell('', 'OVERRIDE', fast ? `${sw4(lo('x'))}…${sw4(hi('x'))}` : sw4(c.x), `→ 0…${FB_MAX}`)
      where = cell('', tr('asignados', 'bound'), `<span class="l">fb ${fast ? lo('fb') + '…' + hi('fb') : c.fb}</span><span class="l">${tr('de', 'of')} ${FB_MAX}</span>`, tr('el CV fija el valor', 'the CV sets the value'))
    } else {
      const raw = 2 * c.x + w
      mix = mode === 'PATCH_CV'
        ? cell('', 'PATCH+CV', `${tr('cerca de', 'near')} ${base} ${fast ? '±' + Math.max(Math.abs(2 * lo('x')), Math.abs(2 * hi('x'))) : sg(2 * c.x)}`, fast ? (S.clipLo || S.clipHi ? tr('recorta en ', 'clips at ') + clipAt : tr('perilla + 2 × CV', 'knob + 2 × CV')) : raw > 127 || raw < -128 ? tr('recortado en ', 'clipped at ') + (raw > 0 ? 'D' : 'A') : tr('perilla + 2 × CV', 'knob + 2 × CV'))
        : cell('', 'MORPH', `pos ${fast ? pad(String(lo('pos')), 3) + '…' + pad(String(hi('pos')), 3) : pad(String(c.pos), 3) + ' / 255'}`, tr('la perilla no cuenta', 'the knob does not count'))
      let lines
      if (fast) lines = `<span class="l">${near(lo('pos'))} ↔ ${near(hi('pos'))}</span><span class="l"> </span>`
      else {
        const [seg, tt] = fw.segment[c.pos], share = tt <= -127 ? 0 : tt >= 127 ? 1 : (tt + 128) / 256
        lines = sceneLine(seg, Math.round((1 - share) * 100)) + sceneLine(seg + 1, Math.round(share * 100))
      }
      const algs = fast ? [ALG_AT(lo('pos')), ALG_AT(hi('pos'))] : [ALG_AT(c.pos)]
      const note = bind === 'all' ? (algs.length > 1 && algs[0] !== algs[1] ? tr(`algoritmo salta ${'ABCD'[algs[0]]}↔${'ABCD'[algs[1]]}`, `algorithm jumps ${'ABCD'[algs[0]]}↔${'ABCD'[algs[1]]}`) : tr(`algoritmo: ${'ABCD'[algs[0]]}, salta por cuartos`, `algorithm: ${'ABCD'[algs[0]]}, jumps by quarters`)) : tr('cuánto de cada escena', 'how much of each scene')
      where = cell('', tr('asignados', 'bound'), lines, note)
    }
    $('mod-read').innerHTML = cvBox + xBox + (bind === 'none' ? mix.replace('class="c"', 'class="c off"') + cell('', tr('asignados', 'bound'), tr('<span class="l">ninguno</span>', '<span class="l">none</span>') + '<span class="l"> </span>', tr('el CV no llega a nada', 'the CV reaches nothing')) : mix + where)
  }
  function show() {
    $('mod-tabs').querySelectorAll('button').forEach((b) => b.setAttribute('aria-checked', b.dataset.m === mode))
    $('mod-cable').setAttribute('aria-pressed', patched)
    $('mod-cable').textContent = patched ? tr('Cable en X: LFO ±5 V', 'Cable in X: LFO ±5 V') : tr('Sin cable en X', 'No cable in X')
    $('mod-rate').disabled = !patched
    $('mod-rate-out').textContent = num(hz, 2) + ' Hz'
    const a = MOD.trimmer(att)
    $('mod-att').querySelector('output').textContent = patched ? gain(a) : a === 0 ? tr('al centro: 0', 'centered: 0') : tr('fijo en ', 'fixed at ') + (a > 0 ? '+' : '') + a
    const bi = nearestScene(w + 128, SCENE_POS), base = tr('cerca de ', 'near ') + 'ABCD'[bi]
    const knobIdle = bind === 'all' && mode !== 'PATCH_CV'
    $('mod-w').querySelector('output').textContent = knobIdle ? tr('no cuenta', 'does not count') : bind === 'none' ? tr('todo ', 'everything ') + base : mode !== 'PATCH_CV' ? tr('lo demás ', 'the rest ') + base : base + tr(' + el CV', ' + the CV')
    $('mod-w').classList.toggle('idle', knobIdle)
    $('mod-bind').querySelectorAll('button').forEach((b) => b.setAttribute('aria-checked', b.dataset.b === bind))
    $('mod-state').innerHTML = tr('Perilla PATCH más ', 'PATCH knob nearest ') + `<b>${base}</b> <i class="sw" style="--c:${COL[bi]}"></i>(${fw.scenes[bi]}) · X: <b>${bind === 'bright' && mode === 'OVERRIDE' ? tr('el feedback', 'the feedback') : BIND[bind]}</b> ${tr('en', 'in')} ${LABEL[mode]}` + (zOn ? tr(' · Z: <b>lo demás</b>, MORPH', ' · Z: <b>the rest</b>, MORPH') : '')
    $('mod-steps').querySelectorAll('button').forEach((b) => b.setAttribute('aria-checked', +b.dataset.s === step))
    $('mod-step-say').textContent = step ? STEPS[step - 1].say : tr('Cambiado a mano. Tocá un paso para volver al ejemplo.', 'Changed by hand. Tap a step to go back to the example.')
    $('mod-bind').querySelectorAll('button').forEach((b) => {
      const [plain, ovr] = b.children
      if (ovr) { plain.hidden = mode === 'OVERRIDE'; ovr.hidden = mode !== 'OVERRIDE' }
      b.disabled = mode === 'OVERRIDE' && b.dataset.b === 'all'
    })
    $('mod-z').textContent = zOn ? Z_SAY[1] : Z_SAY[0]
    $('mod-z').classList.toggle('idle', !zOn)
    $('mod-say').textContent = SAY[mode]
  }
  // run while on screen or sounding; the chain is sampled at 60 Hz
  let last = 0, lastRead = 0, visible = false
  const READ_MS = 100 // the boxes change ~10 times a second: readable; the plot runs every frame
  new IntersectionObserver((es) => { visible = es[0].isIntersecting; if (visible) requestAnimationFrame(tick) }).observe(box)
  function tick(now) {
    const dt = last ? Math.min(0.1, (now - last) / 1000) : 0; last = now
    if (patched) phase = (phase + 2 * Math.PI * hz * dt) % (2 * Math.PI)
    hist.push(stamp(chain(phase), now / 1000)); if (hist.length > N) hist.shift()
    zPhase = (zPhase + 2 * Math.PI * Z_HZ * dt) % (2 * Math.PI); histZ.push(stamp(zChain(zPhase), now / 1000)); if (histZ.length > N) histZ.shift()
    plot()
    if (now - lastRead >= READ_MS) { readout(); lastRead = now }
    update(lab)
    if (visible || isSounding(lab)) requestAnimationFrame(tick); else last = 0
  }
  const reserve = () => { reserveText($('mod-z'), Z_SAY); reserveText($('mod-say'), Object.values(SAY)); reserveText($('mod-step-say'), [...STEPS.map((st) => st.say), tr('Cambiado a mano. Tocá un paso para volver al ejemplo.', 'Changed by hand. Tap a step to go back to the example.')]) }
  REDRAW.push(() => { reserve(); plot() })
  reserve(); goStep(1)
  refill()
  plot(); readout()
})()
