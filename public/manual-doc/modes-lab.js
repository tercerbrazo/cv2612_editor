import { isSounding, live, play, register, stop } from './audio.js'
import { REDRAW, reserveText } from './draw.js'
import { fwData } from './fw.js'
import { bipolarKnob } from './knob.js'
import { makeVoiceEngine } from './voice-engine.js'
import { channelWrites, keyWrite, midiToHz, pitchWrites, ymPitch } from './ym2612.js'

// play-modes lab: a playable keyboard, the Y/Z knobs and the six voices, on the firmware's own tables
;(() => {
  const box = document.getElementById('modeslab'); if (!box) return
  const fw = fwData()
  const T = fw.voices; if (!T) throw new Error('play-mode lab: #fw-data has no voices: the page needs data-voice-lab')
  const $ = (id) => document.getElementById(id)
  const eng = makeVoiceEngine(T)
  const NAMES = ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B']
  const noteName = (semi) => { const n = Math.round(semi); return NAMES[((n % 12) + 12) % 12] + (Math.floor(n / 12) - 1) }
  const cents = (semi) => { const c = Math.round((semi - Math.round(semi)) * 100); return c ? (c > 0 ? '+' : '') + c + ' cents' : '' }
  const rgb = Object.fromEntries(fw.modes.map((m) => [m.name, `rgb(${m.rgb.join(',')})`]))
  // a near-white LED colour (POLY) would vanish on the paper: mark it in ink
  const lum = Object.fromEntries(fw.modes.map((m) => [m.name, (0.2126 * m.rgb[0] + 0.7152 * m.rgb[1] + 0.0722 * m.rgb[2]) / 255]))
  const mark = (m) => (lum[m] > 0.85 ? 'var(--ink)' : rgb[m])
  const USES = { DUO: 'y', TRIO: 'yz', CHORD: 'y' }
  const SAY = {
    MONO: 'Las 6 voces tocan la misma nota. Apretá una tecla y, sin soltarla, otra: la altura cambia sin volver a atacar. Soltá la segunda y vuelve a la primera.',
    DUO: 'Las voces 1 a 3 tocan la nota y las 4 a 6 un intervalo arriba o abajo. Girá Y: el intervalo es continuo, no salta de semitono en semitono. Al centro, unísono.',
    TRIO: 'Tres pares: 1-2 en la nota, 3-4 al intervalo de Y, 5-6 al de Z. Girá las dos perillas.',
    CHORD: 'Una tecla, tres notas del acorde, dos voces por nota. Girá Y para elegir el acorde. Los de séptima (min7, dom7, maj7) tocan fundamental, tercera y séptima: sin la quinta.',
    SEQ: 'Cada nota que tocás avanza un paso. De fábrica, una escalera: paso 1 la voz 1, paso 2 la voz 2… y vuelve a empezar.',
    RAND: 'Cada nota cae en una voz al azar, nunca en la misma dos veces seguidas. Tocá la misma tecla varias veces.',
    POLY: 'Una nota por voz: hasta 6 notas a la vez. Con «Mantener teclas» armá un acorde de 7: la séptima le roba la voz a la más vieja.',
  }
  // --- mode selector
  const tabs = $('mode-tabs')
  tabs.innerHTML = T.modes.map((m) => `<button type="button" role="radio" data-m="${m}"><span class="led" style="--c:${rgb[m]}"></span>${m}</button>`).join('')
  tabs.addEventListener('click', (e) => { const b = e.target.closest('button'); if (b) setMode(b.dataset.m) })
  // --- Y / Z trimmers
  function trimmer(id, set) {
    const el = $(id), out = el.querySelector('output')
    const k = bipolarKnob(el.querySelector('svg'), (v) => { set(v); show() })
    return { el, out, get: k.get, set: k.set }
  }
  const ty = trimmer('trim-y', (v) => eng.setY(v)), tz = trimmer('trim-z', (v) => eng.setZ(v))
  const semis = (x) => { const r = Math.round(x * 100) / 100; return r === 0 ? 'unísono' : (r > 0 ? '+' : '−') + Math.abs(r).toFixed(Math.abs(r) % 1 ? 2 : 0) + ' st' }
  // --- keyboard: two octaves, C3..B4
  const LOW = 48, HIGH = 71
  const kbd = $('mode-kbd'), whites = []
  for (let n = LOW; n <= HIGH; n++) if (!NAMES[n % 12].includes('#')) whites.push(n)
  const xOf = (semi) => { // horizontal centre of a (possibly fractional) pitch, as % of the keyboard
    const lo = Math.floor(semi), f = semi - lo
    const c = (n) => { const w = whites.indexOf(n); return w >= 0 ? (w + 0.5) / whites.length : whites.indexOf(n - 1) >= 0 ? (whites.indexOf(n - 1) + 1) / whites.length : NaN }
    return (c(lo) + (c(lo + 1) - c(lo)) * f) * 100
  }
  kbd.innerHTML = whites.map((n) => `<div class="w" data-n="${n}">${n % 12 === 0 ? noteName(n) : ''}</div>`).join('') +
    whites.filter((n) => NAMES[(n + 1) % 12].includes('#') && n + 1 <= HIGH).map((n) => `<div class="b" data-n="${n + 1}" style="left:calc(${((whites.indexOf(n) + 1) / whites.length) * 100}% - 2.2%)"></div>`).join('')
  const down = new Set()
  let latch = false, octave = 0
  function press(n) {
    if (latch && down.has(n)) return release(n, true)
    if (down.has(n)) return
    ensureSound()
    down.add(n); eng.noteOn(n); show()
  }
  function release(n, force) {
    if (!down.has(n) || (latch && !force)) return
    down.delete(n); eng.noteOff(n); show()
  }
  kbd.addEventListener('pointerdown', (e) => { const k = e.target.closest('[data-n]'); if (k) { e.preventDefault(); kbd.setPointerCapture?.(e.pointerId); press(+k.dataset.n); kbd.dataset.p = k.dataset.n } })
  const up = () => { if (kbd.dataset.p) { release(+kbd.dataset.p); delete kbd.dataset.p } }
  kbd.addEventListener('pointerup', up); kbd.addEventListener('pointercancel', up)
  // computer keys, the usual DAW layout: A=C, W=C#, S=D ... K=C of the next octave
  const KEYS = 'awsedftgyhujk'
  const inView = () => { const r = box.getBoundingClientRect(); return r.top < innerHeight && r.bottom > 0 }
  addEventListener('keydown', (e) => {
    if (e.repeat || e.metaKey || e.ctrlKey || e.altKey || !inView() || /INPUT|TEXTAREA/.test(document.activeElement?.tagName)) return
    const i = KEYS.indexOf(e.key.toLowerCase())
    if (i >= 0 && LOW + 12 + octave * 12 + i <= HIGH) { e.preventDefault(); press(LOW + 12 + octave * 12 + i) }
    if (e.key === '-') octave = -1
    if (e.key === '+' || e.key === '=') octave = 0
  })
  addEventListener('keyup', (e) => { const i = KEYS.indexOf(e.key.toLowerCase()); if (i >= 0) release(LOW + 12 + octave * 12 + i) })
  $('mode-latch').addEventListener('click', (e) => {
    latch = !latch; e.currentTarget.setAttribute('aria-pressed', latch)
    if (!latch) [...down].forEach((n) => release(n, true))
  })
  // --- sound: each voice is one of the chip's six channels, keyed as the module keys it, playing a factory instrument
  const INST = fw.recipes?.[box.dataset.recipe]?.inst
  if (!INST) throw new Error('play-mode lab: #fw-data has no instrument for data-recipe: run gen_manual_data.py --inject')
  const voiceWrites = (vs) => vs.flatMap((v, ch) => { const p = ymPitch(midiToHz(v.semi)); return [...pitchWrites(ch, p.fnum, p.block), keyWrite(ch, v.on)] })
  const setup = () => [0, 1, 2, 3, 4, 5].flatMap((ch) => channelWrites(INST, ch))
  // levelled per mode on one key held, as a fresh engine with these Y/Z voices it
  const reference = () => {
    const e = makeVoiceEngine(T); e.setMode(eng.mode); e.setY(eng.y); e.setZ(eng.z); e.noteOn(60)
    return { writes: [...setup(), ...voiceWrites(e.voices())] }
  }
  const lab = register('modeslab', { idle: '🔊 Sonido', scene: () => ({ writes: setup() }), measure: () => [reference()], loudKey: () => 'voices ' + eng.mode })
  let wantSound = true, sent = []
  async function ensureSound() {
    if (!wantSound || isSounding(lab)) return
    sent = []
    await play(lab)
    sound()
  }
  // only what changed since the last call: a pitch, a key
  function sound() {
    if (!isSounding(lab)) return
    const vs = eng.voices(), w = []
    vs.forEach((v, ch) => {
      const p = ymPitch(midiToHz(v.semi)), was = sent[ch]
      if (v.on && (!was || was.fnum !== p.fnum || was.block !== p.block)) w.push(...pitchWrites(ch, p.fnum, p.block))
      if (!was || was.on !== v.on) w.push(keyWrite(ch, v.on))
      sent[ch] = { on: v.on, fnum: v.on ? p.fnum : was?.fnum, block: v.on ? p.block : was?.block }
    })
    if (w.length) live(lab, w)
  }
  $('modes-play').addEventListener('click', (e) => {
    wantSound = !wantSound; const b = e.currentTarget
    b.setAttribute('aria-pressed', wantSound); b.textContent = wantSound ? '🔊 Sonido' : '🔇 Sin sonido'
    if (!wantSound && isSounding(lab)) stop(lab)
  })
  // --- view
  $('mode-voices').innerHTML = [1, 2, 3, 4, 5, 6].map((n) => `<div class="v off"><small>voz ${n}</small><b>·</b><i></i></div>`).join('')
  function show() {
    const m = eng.mode, c = mark(m), vs = eng.voices()
    tabs.querySelectorAll('button').forEach((b) => b.setAttribute('aria-checked', b.dataset.m === m))
    $('mode-voices').querySelectorAll('.v').forEach((el, i) => {
      const v = vs[i]
      el.className = 'v ' + (v.on ? 'on' : 'off'); el.style.setProperty('--c', c)
      el.querySelector('b').textContent = v.on ? noteName(v.semi) : '·'
      el.querySelector('i').textContent = v.on ? cents(v.semi) : ''
    })
    // voices that share a pitch share one chip: "1·2·3"
    const at = new Map()
    vs.forEach((v, i) => { if (v.on && v.semi >= LOW - 0.5 && v.semi <= HIGH + 0.5) { const k = v.semi.toFixed(3); at.set(k, [...(at.get(k) || []), i + 1]) } })
    $('mode-marks').innerHTML = [...at].map(([s, ns]) => `<span style="--c:${c};left:${xOf(+s).toFixed(2)}%">${ns.join('·')}</span>`).join('')
    kbd.querySelectorAll('[data-n]').forEach((k) => k.classList.toggle('down', down.has(+k.dataset.n)))
    const use = USES[m] || ''
    ty.el.classList.toggle('idle', !use.includes('y')); tz.el.classList.toggle('idle', !use.includes('z'))
    ty.out.textContent = m === 'CHORD' ? eng.chordName() : use.includes('y') ? semis(eng.intervalY()) : 'libre: modula'
    tz.out.textContent = use.includes('z') ? semis(eng.intervalZ()) : 'libre: modula'
    $('mode-say').textContent = SAY[m] || ''
    sound()
  }
  // the module cuts every voice on a mode change (reset_voices); here the keys still down
  // strike again in the new mode, so the same chord can be compared across modes
  function setMode(m) {
    eng.setMode(m); eng.setY(ty.get()); eng.setZ(tz.get())
    for (const n of down) eng.noteOn(n)
    show()
  }
  const reserve = () => reserveText($('mode-say'), Object.values(SAY))
  reserve(); REDRAW.push(reserve)
  setMode('MONO')
})()

// play-mode table: "Probar" puts that mode on the lab below and scrolls to it
document.querySelectorAll('[data-try]').forEach((b) => b.addEventListener('click', () => {
  document.querySelector(`#mode-tabs [data-m="${b.dataset.try}"]`)?.click()
  document.getElementById('modeslab')?.scrollIntoView({ behavior: 'smooth', block: 'center' })
}))
