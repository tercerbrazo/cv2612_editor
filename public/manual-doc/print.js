// paper cannot click: every <details> prints open, and the ones opened here close again after
const opened = new Set()
function forPrint(printing) {
  if (printing) {
    for (const d of document.querySelectorAll('details:not([open])')) {
      d.open = true
      opened.add(d)
    }
  } else {
    for (const d of opened) d.open = false
    opened.clear()
  }
}
const media = matchMedia('print')
media.addEventListener('change', (e) => forPrint(e.matches))
addEventListener('beforeprint', () => forPrint(true))
addEventListener('afterprint', () => forPrint(false))
