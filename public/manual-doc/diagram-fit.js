import { MIN_TEXT_PX } from './draw.js'

// a wide diagram never shrinks its smallest label below MIN_TEXT_PX: its .diagram wrapper scrolls instead
function fitDiagram(svg) {
  const sizes = [...svg.querySelectorAll('text')].map((t) => parseFloat(getComputedStyle(t).fontSize))
  const vb = svg.viewBox.baseVal
  if (!sizes.length || !vb?.width) throw new Error(`diagram-fit: ${svg.getAttribute('aria-label')} has no text or no viewBox`)
  svg.style.minWidth = `${Math.ceil((vb.width * MIN_TEXT_PX) / Math.min(...sizes))}px`
}

for (const svg of document.querySelectorAll('.diagram > svg')) if (svg.querySelector('text')) fitDiagram(svg)

export { fitDiagram }
