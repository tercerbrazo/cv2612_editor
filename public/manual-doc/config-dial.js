import { tr } from './lang.js'
import { evenZone, fwData, zoneCentre } from './fw.js'
import { bipolarKnob } from './knob.js'

// Config-mode dial and scale list, from the firmware facts in #fw-data.
;(() => {
  const fw = fwData()
  const ES = { 'chromatic': tr('Cromática', 'Chromatic'), 'major (ionian)': tr('Mayor', 'Major'), 'natural minor': tr('Menor natural', 'Natural minor'), 'harmonic minor': tr('Menor armónica', 'Harmonic minor'),
    'dorian': tr('Dórica', 'Dorian'), 'pentatonic major': tr('Pentatónica mayor', 'Pentatonic major'), 'pentatonic minor': tr('Pentatónica menor', 'Pentatonic minor') }
  const list = document.getElementById('scale-list')
  fw.scales.forEach((sc) => {
    const li = document.createElement('li')
    const es = ES[sc.name]
    if (!es) console.warn('manual: no Spanish name for scale', sc.name)
    li.innerHTML = `<span class="led" style="--c:${sc.led}"></span>${es || '⚠ ' + sc.name}`
    list.appendChild(li)
  })
  const n = fw.instruments.length
  const inp = document.getElementById('dial-in'), name = document.getElementById('dial-name'), led = document.getElementById('dial-led'), pos = document.getElementById('dial-pos')
  const strip = document.getElementById('dial-strip')
  inp.max = n
  strip.style.setProperty('--n', n)
  strip.innerHTML = fw.instruments.map((i) => `<i style="background:${i.led}"></i>`).join('')
  const toKnob = (z) => zoneCentre(z, n + 1)
  const knob = bipolarKnob(document.querySelector('#dial .knob'), (v) => {
    const z = evenZone(v, n + 1)
    if (z !== +inp.value) { inp.value = z; show() }
  }, { hw: true })
  let blink = null
  function show() {
    const z = +inp.value
    clearInterval(blink)
    if (z === 0) {
      name.textContent = tr('Volver a lo guardado', 'Back to what is stored')
      pos.textContent = tr(`posición 0 (de 0 a ${n}) · el LED parpadea en rojo, verde, azul o gris según la escena (A, B, C, D)`, `position 0 (of 0 to ${n}) · the LED blinks red, green, blue or gray depending on the scene (A, B, C, D)`)
      let on = true; led.style.setProperty('--c', 'var(--scene-a)')
      blink = setInterval(() => { on = !on; led.style.setProperty('--c', on ? 'var(--scene-a)' : 'var(--led-off)') }, 256)
    } else {
      const it = fw.instruments[z - 1]
      name.textContent = it.name
      pos.textContent = tr(`posición ${z} (de 0 a ${n})`, `position ${z} (of 0 to ${n})`)
      led.style.setProperty('--c', it.led)
    }
  }
  inp.addEventListener('input', () => { knob.set(toKnob(+inp.value)); show() })
  knob.set(toKnob(+inp.value))
  show()
})()
