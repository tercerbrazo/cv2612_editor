// a bipolar panel knob, -128..127 with 0 at 12 o'clock over ±PANEL_SWEEP: drag up/down, wheel, arrows.
// the pot's travel is not documented (RV09: 280 or 300 degrees by series): the panel drawing's ±120
export const PANEL_SWEEP = 120
// mouse travel from one end of a knob to the other
const DRAG_PX = 200
// Up turns the knob clockwise, down back, from where it is: a press alone moves nothing.
// Past an end the extra travel is dropped, so turning back answers at once.
export function dragUpDown(svg, get, set, [min, max]) {
  svg.addEventListener('pointerdown', (e) => {
    if (e.button !== 0) return
    svg.setPointerCapture(e.pointerId)
    let y = e.clientY, v = get()
    svg.onpointermove = (ev) => {
      v = Math.max(min, Math.min(max, v + ((y - ev.clientY) * (max - min)) / DRAG_PX))
      y = ev.clientY
      set(v)
    }
    svg.onpointerup = svg.onpointercancel = () => { svg.onpointermove = null }
  })
}
// opts.scenes: colours of A..D, drawn at opts.sceneAt (-128..127, where the morph puts them; PATCH knob); opts.ends: [left, right] colours;
// opts.hw: the PATCH knob over the plain tick scale; without scenes or hw, a trimmer
function bipolarKnob(svg, onChange, opts = {}) {
  const SWEEP = PANEL_SWEEP, R = 34, rad = (d) => ((d - 90) * Math.PI) / 180, ang = (v) => ((v + 0.5) / 127.5) * SWEEP
  const green = !!(opts.scenes || opts.hw)
  let val = 0
  function draw() {
    let g = ''
    if (opts.scenes) opts.sceneAt.forEach((t, i) => {
      const d = ang(t), x = Math.cos(rad(d)) * (R + 11), y = Math.sin(rad(d)) * (R + 11), lx = Math.cos(rad(d)) * (R + 24), ly = Math.sin(rad(d)) * (R + 24)
      g += `<circle cx="${x}" cy="${y}" r="4" fill="${opts.scenes[i]}" stroke="var(--bg)" stroke-width="1"/><text x="${lx}" y="${ly + 6}" text-anchor="middle" font-size="18" font-weight="600" font-family="var(--f-panel)" fill="var(--fg)">${'ABCD'[i]}</text>`
    })
    else for (let d = -SWEEP; d <= SWEEP; d += 30) {
      if (opts.ends && Math.abs(d) === SWEEP) {
        const x = Math.cos(rad(d)) * (R + 12), y = Math.sin(rad(d)) * (R + 12)
        g += `<circle cx="${x}" cy="${y}" r="6" fill="${opts.ends[d < 0 ? 0 : 1]}" stroke="var(--bg)" stroke-width="1"/>`
        continue
      }
      const r0 = R + 6, r1 = R + (d === 0 ? 15 : 11)
      g += `<line x1="${Math.cos(rad(d)) * r0}" y1="${Math.sin(rad(d)) * r0}" x2="${Math.cos(rad(d)) * r1}" y2="${Math.sin(rad(d)) * r1}" stroke="var(--fg)" stroke-width="${d === 0 ? 3 : 1.6}"/>`
    }
    g += green
      ? `<g transform="rotate(${ang(val)})"><circle r="${R}" fill="var(--hw-ink)" stroke="var(--line)"/><circle r="${R * 0.82}" fill="var(--knob-hw)"/><line x1="0" y1="0" x2="0" y2="${-R * 0.83}" stroke="var(--hw-ink)" stroke-width="5" stroke-linecap="round"/></g>`
      : `<g transform="rotate(${ang(val)})"><circle r="${R}" fill="var(--hw-ink)" stroke="var(--knob-hw)" stroke-width="1.5"/><line x1="0" y1="0" x2="0" y2="${-R * 0.71}" stroke="var(--hw-panel)" stroke-width="5" stroke-linecap="round"/></g>`
    svg.innerHTML = g
    svg.setAttribute('aria-valuenow', val)
  }
  function set(v) { val = Math.max(-128, Math.min(127, Math.round(v))); draw(); onChange(val) }
  dragUpDown(svg, () => val, set, [-128, 127])
  svg.addEventListener('wheel', (e) => { e.preventDefault(); set(val + (e.deltaY < 0 ? 4 : -4)) }, { passive: false })
  svg.addEventListener('keydown', (e) => {
    const st = { ArrowRight: 2, ArrowUp: 2, ArrowLeft: -2, ArrowDown: -2, PageUp: 16, PageDown: -16 }[e.key]
    if (st) { e.preventDefault(); set(val + st) }
    if (e.key === 'Home') set(-128)
    if (e.key === 'End') set(127)
  })
  draw()
  return { get: () => val, set }
}

export { bipolarKnob }
