// A table or diagram wider than its box says so below it, instead of a fade over its last column.
import { tr } from './lang.js'
const HINT = tr('deslizá para ver el resto →', 'scroll to see the rest →')
const scrollers = [...document.querySelectorAll('main .tbl, main .diagram')].filter((el) => getComputedStyle(el).overflowX === 'auto')
function mark(el) {
  let hint = el.nextElementSibling?.classList.contains('scroll-hint') ? el.nextElementSibling : null
  const wide = el.scrollWidth > el.clientWidth + 1
  if (!wide) return hint?.remove()
  if (!hint) { hint = Object.assign(document.createElement('p'), { className: 'scroll-hint', textContent: HINT }); hint.setAttribute('aria-hidden', 'true'); el.after(hint) }
  hint.classList.toggle('at-end', el.scrollLeft + el.clientWidth >= el.scrollWidth - 1)
}
const markAll = () => scrollers.forEach(mark)
scrollers.forEach((el) => el.addEventListener('scroll', () => mark(el), { passive: true }))
new ResizeObserver(markAll).observe(document.documentElement)
document.querySelectorAll('details').forEach((d) => d.addEventListener('toggle', markAll))
markAll()

export { markAll }
