// smallest label drawn anywhere on the page, SVG or canvas
const MIN_TEXT_PX = 12
const css = (v) => getComputedStyle(document.documentElement).getPropertyValue(v).trim()
// a colour token resolved to rgb(), so canvases can take tokens built with var() or color-mix()
let probe = null
function cssColor(v) {
  if (!probe) { probe = document.createElement('i'); probe.hidden = true; document.body.append(probe) }
  probe.style.color = `var(${v})`
  const c = getComputedStyle(probe).color
  if (!css(v)) throw new Error(`manual: colour token ${v} is not defined`)
  return c
}
// every lab registers its redraw; canvases follow the layout when the window changes
const REDRAW = []
// text heights reserved before the web fonts arrive are wrong: measure again once they do
window.addEventListener('load', () => (document.fonts?.ready ?? Promise.resolve()).then(() => REDRAW.forEach((f) => f())))
// a link to a section lands before the labs and fonts settle the heights above it: land again on
// every height change until the reader scrolls, clicks or types
const landOnHash = () => { if (location.hash) document.getElementById(location.hash.slice(1))?.scrollIntoView({ behavior: 'instant' }) }
const relander = new ResizeObserver(landOnHash)
relander.observe(document.documentElement)
const READER_MOVES = ['wheel', 'touchstart', 'pointerdown', 'keydown']
const stopRelanding = () => { relander.disconnect(); READER_MOVES.forEach((t) => removeEventListener(t, stopRelanding, true)) }
READER_MOVES.forEach((t) => addEventListener(t, stopRelanding, true))
let redrawTimer = 0
// printing swaps the colour tokens: canvases repaint in the print palette and back
matchMedia('print').addEventListener('change', () => REDRAW.forEach((f) => f()))
window.addEventListener('resize', () => { clearTimeout(redrawTimer); redrawTimer = setTimeout(() => REDRAW.forEach((f) => f()), 120) })
// a text that changes with the controls keeps the height of its longest version, so the
// lab frame never jumps (measured in the page, re-measured on resize)
function reserveText(el, texts) {
  const keep = el.textContent
  el.style.minHeight = ''
  let h = 0
  for (const t of texts) { el.textContent = t; h = Math.max(h, el.getBoundingClientRect().height) }
  el.textContent = keep
  el.style.minHeight = Math.ceil(h) + 'px'
}
// draw at the size the canvas is shown at, so lines and text are never stretched
function fitCanvas(c) {
  const dpr = window.devicePixelRatio || 1, w = Math.round(c.clientWidth * dpr), h = Math.round(c.clientHeight * dpr)
  if (w && h && (c.width !== w || c.height !== h)) { c.width = w; c.height = h }
  return dpr
}
// canvas text has no wrapping of its own: break at spaces to fit maxW
function wrapLines(ctx, text, maxW) {
  const lines = ['']
  for (const word of text.split(' ')) {
    const t = lines[lines.length - 1] ? `${lines[lines.length - 1]} ${word}` : word
    if (lines[lines.length - 1] && ctx.measureText(t).width > maxW) lines.push(word)
    else lines[lines.length - 1] = t
  }
  return lines
}
// the last line sits on yLast, the others above it
function fillLines(ctx, lines, x, yLast, lh) {
  lines.forEach((l, i) => ctx.fillText(l, x, yLast - (lines.length - 1 - i) * lh))
}
function drawWave(canvas, w) {
  const dpr = fitCanvas(canvas), g = canvas.getContext('2d'), W = canvas.width, H = canvas.height
  g.clearRect(0, 0, W, H); g.strokeStyle = cssColor('--accent'); g.lineWidth = 2 * dpr; g.beginPath()
  for (let x = 0; x < W; x++) { const y = H / 2 - w[Math.floor((x / W) * w.length)] * (H / 2 - 6 * dpr); x ? g.lineTo(x, y) : g.moveTo(x, y) }
  g.stroke()
}
// w holds exactly `periods` periods of the note, so DFT bin k is partial k/periods
function drawSpectrum(canvas, w, periods) {
  const dpr = fitCanvas(canvas), N = w.length, K = periods * 32, h = canvas.getContext('2d'), SW = canvas.width, SH = canvas.height, bw = SW / 32
  const base = (MIN_TEXT_PX + 4) * dpr, bar = Math.max(2, 3 * dpr)
  h.clearRect(0, 0, SW, SH)
  for (let k = 1; k < K; k++) {
    let re = 0, im = 0
    for (let i = 0; i < N; i++) { const a = (2 * Math.PI * k * i) / N; re += w[i] * Math.cos(a); im -= w[i] * Math.sin(a) }
    const v = Math.max(0, (20 * Math.log10(Math.hypot(re, im) / (N / 2) + 1e-6) + 60) / 60)
    if (v <= 0) continue
    h.fillStyle = k % periods === 0 ? cssColor('--fg') : cssColor('--hot')
    h.fillRect((k / periods) * bw - bar / 2, SH - base - v * (SH - base - 6 * dpr), bar, v * (SH - base - 6 * dpr))
  }
  h.fillStyle = cssColor('--muted'); h.font = `${MIN_TEXT_PX * dpr}px ${css('--f-mono')}`; h.textAlign = 'center'
  for (let n = 1; n <= 32; n += 4) h.fillText(n, n * bw, SH - 3 * dpr)
}

export { css, cssColor, MIN_TEXT_PX, REDRAW, reserveText, fitCanvas, wrapLines, fillLines, drawWave, drawSpectrum }
