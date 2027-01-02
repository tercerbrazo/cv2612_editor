import { tr } from './lang.js'
import { num } from './num.js'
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
  // what each mode takes from X/Y/Z, measured on the firmware bench (gen_manual_data.py: voices.axes)
  const AXES = T.axes; if (!AXES) throw new Error('play-mode lab: #fw-data has no voices.axes: run gen_manual_data.py --inject')
  const ROLE = { interval: tr('interval', 'intervalo'), chord: tr('chord', 'acorde') }
  const takenBy = (m, a) => AXES[m][a].trim.pitch !== 'none'
  const span = (mask) => { const v = [1, 2, 3, 4, 5, 6].filter((i) => (mask >> (i - 1)) & 1); return v.length > 1 ? `${v[0]}–${v.at(-1)}` : `${v[0]}` }
  const roleText = (m, a) => { const t = AXES[m][a].trim; return takenBy(m, a)
      ? tr(`taken by ${m}: ${ROLE[t.pitch]} of voices ${span(t.voices)}; what is bound to ${a.toUpperCase()} stays on the PATCH knob`, `tomado por ${m}: ${ROLE[t.pitch]} de las voces ${span(t.voices)}; lo asignado a ${a.toUpperCase()} queda en la perilla PATCH`)
      : tr('free: modulates what you bind to it', 'libre: modula lo que le asignes') }
  const SAY = {
    MONO: tr('All 6 voices play the same note. Press a key and, without letting go, another: the pitch changes without a new attack. Let go of the second and it goes back to the first.', 'Las 6 voces tocan la misma nota. Apretá una tecla y, sin soltarla, otra: la altura cambia sin volver a atacar. Soltá la segunda y vuelve a la primera.'),
    DUO: tr('Voices 1 to 3 on the note; 4 to 6, an interval above or below. Turn Y: the interval is continuous; at the center, unison.', 'Voces 1 a 3 en la nota; 4 a 6, un intervalo arriba o abajo. Girá Y: el intervalo es continuo; al centro, unísono.'),
    TRIO: tr('Three pairs: 1-2 on the note, 3-4 at the interval of Y, 5-6 at that of Z. Turn both knobs.', 'Tres pares: 1-2 en la nota, 3-4 al intervalo de Y, 5-6 al de Z. Girá las dos perillas.'),
    CHORD: tr('One key, three notes, two voices per note. Turn Y to pick the chord. The seventh chords (min7, dom7, maj7) leave out the fifth.', 'Una tecla, tres notas, dos voces por nota. Girá Y para elegir el acorde. Los de séptima (min7, dom7, maj7) omiten la quinta.'),
    SEQ: tr('Each note advances one step. From the factory, a staircase: step 1 voice 1, step 2 voice 2… and it starts over.', 'Cada nota avanza un paso. De fábrica, una escalera: paso 1 la voz 1, paso 2 la voz 2… y vuelve a empezar.'),
    RAND: tr('Each note lands on a random voice, never the same one twice in a row. Play the same key several times.', 'Cada nota cae en una voz al azar, nunca en la misma dos veces seguidas. Tocá la misma tecla varias veces.'),
    POLY: tr('One note per voice, up to 6. With «Hold keys» build a 7-note chord: the seventh steals the oldest one\'s voice.', 'Una nota por voz, hasta 6. Con «Mantener teclas» armá un acorde de 7: la séptima le roba la voz a la más vieja.'),
  }
  // --- mode selector
  const tabs = $('mode-tabs')
  tabs.innerHTML = T.modes.map((m) => `<button type="button" role="radio" data-m="${m}"><span class="led" style="--c:${rgb[m]}"></span>${m}</button>`).join('')
  tabs.addEventListener('click', (e) => { const b = e.target.closest('button'); if (b) setMode(b.dataset.m) })
  // --- X / Y / Z trimmers
  function trimmer(id, set) {
    const el = $(id), out = el.querySelector('output'), role = el.querySelector('.role')
    const k = bipolarKnob(el.querySelector('svg'), (v) => { set(v); show() })
    return { el, out, role, get: k.get, set: k.set }
  }
  const knobs = { x: trimmer('trim-x', () => {}), y: trimmer('trim-y', (v) => eng.setY(v)), z: trimmer('trim-z', (v) => eng.setZ(v)) }
  const ty = knobs.y, tz = knobs.z
  // the engine replays the firmware's voices (checked by gen_manual_data.py): it must agree with the measured axes
  const pitchOf = { y: { interval: () => semis(eng.intervalY()), chord: () => eng.chordName() }, z: { interval: () => semis(eng.intervalZ()) } }
  for (const m of T.modes) for (const a of 'xyz') {
    const e = makeVoiceEngine(T), set = (v) => (a === 'y' ? e.setY(v) : a === 'z' ? e.setZ(v) : 0)
    e.setMode(m); set(-100); e.noteOn(60)
    const lo = e.voices().map((x) => x.semi); set(100)
    const mask = e.voices().reduce((k, x, i) => (x.semi !== lo[i] ? k | (1 << i) : k), 0)
    const want = AXES[m][a].trim, cv = AXES[m][a].cv
    if (mask !== want.voices || (want.pitch !== 'none' && !pitchOf[a]?.[want.pitch]))
      throw new Error(`play-mode lab: ${m} ${a.toUpperCase()} moves voices ${mask} here, the firmware ${want.voices} (${want.pitch})`)
    // the legend says the CV does what the trimmer does and a taken axis drops its bindings
    if (cv.pitch !== want.pitch || cv.voices !== want.voices || want.param === takenBy(m, a) || cv.param === takenBy(m, a))
      throw new Error(`play-mode lab: ${m} ${a.toUpperCase()} breaks the legend: ${JSON.stringify(AXES[m][a])}`)
  }
  const semis = (x) => { const r = Math.round(x * 100) / 100; return r === 0 ? tr('unison', 'unísono') : (r > 0 ? '+' : '−') + num(Math.abs(r), Math.abs(r) % 1 ? 2 : 0) + ' st' }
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
  // computer keys by position, as the editor's piano: home row white, the row above black; Z and X change octave
  const KEYS = ['KeyA', 'KeyW', 'KeyS', 'KeyE', 'KeyD', 'KeyF', 'KeyT', 'KeyG', 'KeyY', 'KeyH', 'KeyU', 'KeyJ', 'KeyK', 'KeyO', 'KeyL', 'KeyP', 'Semicolon']
  const byKey = new Map() // each key ends the note it started, whatever the octave is by then
  const inView = () => { const r = box.getBoundingClientRect(); return r.top < innerHeight && r.bottom > 0 }
  addEventListener('keydown', (e) => {
    if (e.repeat || e.metaKey || e.ctrlKey || e.altKey || !inView() || /INPUT|TEXTAREA/.test(document.activeElement?.tagName)) return
    if (e.code === 'KeyZ') octave = -1
    if (e.code === 'KeyX') octave = 0
    const i = KEYS.indexOf(e.code), n = LOW + 12 + octave * 12 + i
    if (i >= 0 && n <= HIGH) { e.preventDefault(); byKey.set(e.code, n); press(n) }
  })
  addEventListener('keyup', (e) => { if (byKey.has(e.code)) { release(byKey.get(e.code)); byKey.delete(e.code) } })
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
  const lab = register('modeslab', { idle: tr('🔊 Sound', '🔊 Sonido'), scene: () => ({ writes: setup() }), measure: () => [reference()], loudKey: () => 'voices ' + eng.mode })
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
    b.setAttribute('aria-pressed', wantSound); b.textContent = wantSound ? tr('🔊 Sound', '🔊 Sonido') : tr('🔇 No sound', '🔇 Sin sonido')
    if (!wantSound && isSounding(lab)) stop(lab)
  })
  // --- view
  $('mode-voices').innerHTML = [1, 2, 3, 4, 5, 6].map((n) => `<div class="v off"><small>${tr('voice', 'voz')} ${n}</small><b>·</b><i></i></div>`).join('')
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
    for (const a of 'xyz') {
      const k = knobs[a], taken = takenBy(m, a)
      k.el.classList.toggle('taken', taken); k.el.style.setProperty('--c', mark(m))
      k.out.textContent = taken ? pitchOf[a][AXES[m][a].trim.pitch]() : ''
      k.role.textContent = roleText(m, a)
    }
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
  // the play-mode table's X · Y · Z column, from the same measurement
  const SAYS = { interval: tr('sets the interval', 'fija el intervalo'), chord: tr('picks the chord', 'elige el acorde') }
  for (const el of document.querySelectorAll('[data-axes]')) {
    const m = el.dataset.axes
    if (!AXES[m]) throw new Error(`play-mode table: no axes for ${m}`)
    el.innerHTML = [...'xyz'].map((a) => { const A = a.toUpperCase(); return takenBy(m, a) ? `<span class="chip c${A}" title="${A} ${SAYS[AXES[m][a].trim.pitch]}">${A}</span>` : `<span class="chip">${A}</span>` }).join('')
  }
  const reserve = () => {
    reserveText($('mode-say'), Object.values(SAY))
    for (const a of 'xyz') reserveText(knobs[a].role, T.modes.map((m) => roleText(m, a)))
  }
  reserve(); REDRAW.push(reserve)
  setMode('MONO')
})()

// play-mode table: "Probar" puts that mode on the lab below and scrolls to it
document.querySelectorAll('[data-try]').forEach((b) => b.addEventListener('click', () => {
  document.querySelector(`#mode-tabs [data-m="${b.dataset.try}"]`)?.click()
  document.getElementById('modeslab')?.scrollIntoView({ behavior: 'smooth', block: 'center' })
}))
