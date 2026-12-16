import { evenZone, fwData, zoneCentre } from './fw.js'
import { bipolarKnob } from './knob.js'

// Config-mode dial and scale list, from the firmware facts in #fw-data.
;(() => {
  const fw = fwData()
  const ES = { 'chromatic': 'Cromática', 'major (ionian)': 'Mayor', 'natural minor': 'Menor natural', 'harmonic minor': 'Menor armónica',
    'dorian': 'Dórica', 'pentatonic major': 'Pentatónica mayor', 'pentatonic minor': 'Pentatónica menor' }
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
      name.textContent = 'Volver a lo guardado'
      pos.textContent = `posición 0 (de 0 a ${n}) · el LED parpadea en rojo, verde, azul o gris según la escena (A, B, C, D)`
      let on = true; led.style.setProperty('--c', 'var(--scene-a)')
      blink = setInterval(() => { on = !on; led.style.setProperty('--c', on ? 'var(--scene-a)' : 'var(--led-off)') }, 256)
    } else {
      const it = fw.instruments[z - 1]
      name.textContent = it.name
      pos.textContent = `posición ${z} (de 0 a ${n})`
      led.style.setProperty('--c', it.led)
    }
  }
  inp.addEventListener('input', () => { knob.set(toKnob(+inp.value)); show() })
  knob.set(toKnob(+inp.value))
  show()
})()
