// a control the tutorial names (data-ctl="area:key") shows the editor's own icon, not a look-alike glyph
import { ICON_PATH } from './icon-paths.js'

const SVG = 'http://www.w3.org/2000/svg'
for (const el of document.querySelectorAll('.uictl[data-icon]')) {
  const d = ICON_PATH[el.dataset.icon]
  if (!d) throw new Error(`tutorial: no editor icon "${el.dataset.icon}"`)
  const svg = document.createElementNS(SVG, 'svg')
  svg.setAttribute('viewBox', '0 0 14 14')
  svg.setAttribute('aria-hidden', 'true')
  const path = document.createElementNS(SVG, 'path')
  path.setAttribute('d', d)
  svg.append(path)
  el.prepend(svg)
}
