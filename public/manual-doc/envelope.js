import { audioCtx, setAudioCtx, silenceOthers, SOUNDING, WORKLET } from './audio.js'
import { css, drawWave, fitCanvas, REDRAW, reserveText } from './draw.js'
import { envAt, NOTE_S, wave } from './opn2.js'

// lab 3: a plucked note. 1:1 pair (algorithm 2 with slots 2 and 3 silent); the modulator
// envelope is the brightness, the carrier envelope is the volume.
;(() => {
  const $ = (id) => document.getElementById(id)
  const md = $('env-md'), cd = $('env-cd'), play = $('env-play')
  if (!md) return
  const ENV_MSG = {
    swell: 'El brillo sube de a poco: la nota empieza suave y se abre, como un bronce que entra.',
    hold: 'El brillo no cae: el timbre queda igual de áspero mientras la nota se apaga. Suena a órgano, no a cuerda.',
    pluck: 'El brillo cae antes que el volumen: el ataque suena brillante y la cola se vuelve un seno suave. Así suena una cuerda pulsada, y así se hacen los pianos eléctricos FM.',
    even: 'El brillo dura tanto como el volumen: la nota se apaga sin cambiar de color.',
  }
  let ma = 0.005, hold = false // hold: brightness never decays (a preset; the slider stops at 3 s)
  const INDEX = 3.5
  const params = () => ({ alg: 2, mul: [0, 1, 0, 0, 1], lvl: [0, INDEX, 0, 0, 0], fb: 0, env: { ma, md: hold ? 99 : +md.value, cd: +cd.value } })
  const lab = { node: null, btn: play, idle: '▶ Tocar nota' }
  function snapshot(t, P) {
    const k = envAt(t, P.env.ma, P.env.md), v = envAt(t, 0.005, P.env.cd)
    const w = wave({ ...P, lvl: P.lvl.map((l) => l * k) }, 3)
    return w.map((x) => x * v)
  }
  function draw() {
    const P = params(), E = P.env
    $('env-md-o').textContent = E.md >= 99 ? 'se mantiene' : E.md.toFixed(2) + ' s'
    $('env-cd-o').textContent = E.cd.toFixed(2) + ' s'
    const c = $('env-curves'), dpr = fitCanvas(c), g = c.getContext('2d'), W = c.width, H = c.height
    g.clearRect(0, 0, W, H)
    const curve = (fn, color) => {
      g.strokeStyle = color; g.lineWidth = 2.5 * dpr; g.beginPath()
      for (let x = 0; x <= W; x++) { const t = (x / W) * NOTE_S, yy = H - 6 * dpr - fn(t) * (H - 12 * dpr); x ? g.lineTo(x, yy) : g.moveTo(x, yy) }
      g.stroke()
    }
    curve((t) => envAt(t, E.ma, E.md), css('--ink'))
    curve((t) => envAt(t, 0.005, E.cd), css('--knob'))
    for (const [t, id] of [[0.02, 'env-w0'], [1.0, 'env-w1']]) drawWave($(id), snapshot(t, P))
    $('env-say').textContent = E.ma > 0.3 ? ENV_MSG.swell : E.md >= 99 ? ENV_MSG.hold : E.md < E.cd ? ENV_MSG.pluck : ENV_MSG.even
  }
  async function pluck() {
    try {
      if (!audioCtx) {
        setAudioCtx(new AudioContext())
        await audioCtx.audioWorklet.addModule(URL.createObjectURL(new Blob([WORKLET], { type: 'text/javascript' })))
      }
      if (audioCtx.state === 'suspended') await audioCtx.resume()
      silenceOthers(lab)
      SOUNDING.add(lab)
      if (!lab.node) { lab.node = new AudioWorkletNode(audioCtx, 'fm4', { outputChannelCount: [2] }); lab.node.connect(audioCtx.destination) }
      lab.node.port.postMessage({ ...params(), trigger: performance.now() })
    } catch (e) { play.textContent = 'Este navegador no deja reproducir audio acá' }
  }
  play.addEventListener('click', pluck)
  REDRAW.push(() => { reserveText($('env-say'), Object.values(ENV_MSG)); draw() })
  reserveText($('env-say'), Object.values(ENV_MSG))
  md.addEventListener('input', () => { ma = 0.005; hold = false; draw() })
  cd.addEventListener('input', draw)
  document.querySelectorAll('#envlab [data-e]').forEach((b) => b.addEventListener('click', () => {
    const [a, d, v] = b.dataset.e.split(',').map(Number)
    ma = a; hold = d >= 99; md.value = Math.min(d, 3); cd.value = v
    draw()
    pluck()
  }))
  draw()
})()
