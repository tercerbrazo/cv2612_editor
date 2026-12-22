import { tr } from './lang.js'
import { REDRAW, reserveText } from './draw.js'
import { fwData } from './fw.js'
import { bipolarKnob } from './knob.js'
import { makeMod } from './mod-engine.js'

// LED mix lab: the firmware's led_mix (MOD.ledMix, checked against it) on three trimmers
;(() => {
  const box = document.getElementById('ledlab'); if (!box) return
  const MOD = makeMod(fwData().modfacts)
  const $ = (id) => document.getElementById(id)
  const v = { x: 0, y: 0, z: 0 }
  const ENDS = { x: ['rgb(0,255,255)', 'rgb(255,0,0)'], y: ['rgb(255,0,255)', 'rgb(0,255,0)'], z: ['rgb(255,255,0)', 'rgb(0,0,255)'] }
  const NAME = { x: [tr('cian', 'cyan'), tr('rojo', 'red')], y: ['magenta', tr('verde', 'green')], z: [tr('amarillo', 'yellow'), tr('azul', 'blue')] }
  const knobs = {}
  for (const a of ['x', 'y', 'z']) knobs[a] = bipolarKnob($('led-' + a).querySelector('svg'), (val) => { v[a] = val; show() }, { ends: ENDS[a] })
  const PRESETS = [
    [tr('Todo al centro', 'All centered'), { x: 0, y: 0, z: 0 }], [tr('Sólo X a la derecha', 'Only X to the right'), { x: 127, y: 0, z: 0 }],
    [tr('X y Y a la derecha', 'X and Y to the right'), { x: 127, y: 127, z: 0 }], [tr('Z a la izquierda', 'Z to the left'), { x: 0, y: 0, z: -128 }],
  ]
  $('led-presets').innerHTML = PRESETS.map(([t], i) => `<button type="button" data-i="${i}">${t}</button>`).join('')
  $('led-presets').addEventListener('click', (e) => { const b = e.target.closest('button'); if (b) { const p = PRESETS[+b.dataset.i][1]; for (const a of ['x', 'y', 'z']) knobs[a].set(p[a]) } })
  const SAY = {
    off: tr('Los tres ejes en 0: LED apagado, como debe ser. Cerca de las 12 cada trimmer vale 0 (zona muerta del centro).', 'All three axes at 0: LED off, as it should be. Near 12 o\'clock each trimmer is 0 (center dead zone).'),
    norm: tr('La suma pasa de 255: el módulo baja los tres colores en proporción, para que el brillo no cambie.', 'The sum goes over 255: the module lowers the three colors in proportion, so the brightness does not change.'),
    on: tr('El color es la suma de lo que aporta cada eje.', 'The color is the sum of what each axis adds.'),
  }
  function show() {
    const ax = { x: MOD.trimmer(v.x), y: MOD.trimmer(v.y), z: MOD.trimmer(v.z) }
    const [r, g, b] = MOD.ledMix(ax.x, ax.y, ax.z)
    const raw = Math.max(ax.x, 0) + Math.max(-ax.y, 0) + Math.max(-ax.z, 0) + Math.max(ax.y, 0) + Math.max(-ax.x, 0) + Math.max(-ax.z, 0) + Math.max(ax.z, 0) + Math.max(-ax.y, 0) + Math.max(-ax.x, 0)
    // the screen shows the hue at full strength: the real LED is driven brighter than a 127 on a monitor looks
    const k = 255 / Math.max(r, g, b, 1), c = `rgb(${Math.round(r * k)},${Math.round(g * k)},${Math.round(b * k)})`, lit = r + g + b > 0
    $('led-big').style.background = lit ? c : ''
    $('led-big').style.boxShadow = lit ? `0 0 ${18 + (r + g + b) / 12}px ${c}` : 'none'
    $('led-big').setAttribute('aria-label', tr(`LED: rojo ${r}, verde ${g}, azul ${b}`, `LED: red ${r}, green ${g}, blue ${b}`))
    $('led-bars').innerHTML = [[tr('rojo', 'red'), r, 'var(--ax-x)'], [tr('verde', 'green'), g, 'var(--ax-y)'], [tr('azul', 'blue'), b, 'var(--ax-z)']].map(([n, val, col]) => `<div class="bar"><span>${n}</span><i><b style="--c:${col};width:${(val / 255) * 100}%"></b></i><span>${val}</span></div>`).join('')
    for (const a of ['x', 'y', 'z']) $('led-' + a).querySelector('output').textContent = ax[a] === 0 ? tr('0: no aporta', '0: adds nothing') : (ax[a] > 0 ? '+' : '−') + Math.abs(ax[a]) + ' → ' + NAME[a][ax[a] > 0 ? 1 : 0]
    $('led-say').textContent = !lit ? SAY.off : raw > 255 ? SAY.norm : SAY.on
  }
  const reserve = () => reserveText($('led-say'), Object.values(SAY))
  REDRAW.push(reserve); reserve()
  knobs.x.set(100); knobs.y.set(60)
})()
