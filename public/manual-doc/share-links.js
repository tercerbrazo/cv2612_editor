// Shareable sections: a 🔗 on every heading copies the link; the editor around the iframe mirrors the hash.
import { tr } from './lang.js'
(() => {
  const DOCS_ROUTE = '/docs'
  const inEditor = window.parent !== window
  const linkTo = (id) => `${(inEditor ? window.parent : window).location.origin}${DOCS_ROUTE}#${id}`
  const toast = (msg) => {
    const el = Object.assign(document.createElement('div'), { className: 'anchor-toast', role: 'status', textContent: msg })
    document.body.append(el)
    setTimeout(() => el.remove(), 1500)
  }
  const heads = [...document.querySelectorAll('main section[id] > h2, main h3[id]')]
    .filter((h) => !h.closest('.lab, .cover, .spec, header'))
  for (const h of heads) {
    const id = h.id || h.closest('section').id
    const a = Object.assign(document.createElement('a'), { className: 'anchor', href: `#${id}`, textContent: '🔗' })
    a.setAttribute('aria-label', tr(`Copy the link to «${h.textContent.trim()}»`, `Copiar el link a «${h.textContent.trim()}»`))
    a.addEventListener('click', async (e) => {
      e.preventDefault()
      history.replaceState(null, '', `#${id}`)
      window.dispatchEvent(new HashChangeEvent('hashchange'))
      try {
        await navigator.clipboard.writeText(linkTo(id))
        toast(tr('Link copied', 'Link copiado'))
      } catch {
        toast(linkTo(id))
      }
    })
    h.append(a)
  }
  // inside the editor a link shows, copies and opens in a new tab as the docs' own address, not this file's
  if (inEditor) {
    for (const a of document.querySelectorAll('a[href^="#"]')) a.setAttribute('href', DOCS_ROUTE + a.getAttribute('href')) // the panel's pins are SVG links: their .href is read-only
    document.addEventListener('click', (e) => {
      const a = e.target.closest?.(`a[href^="${DOCS_ROUTE}#"]`)
      if (!a || e.defaultPrevented || e.button || e.ctrlKey || e.metaKey || e.shiftKey || e.altKey) return
      e.preventDefault()
      const hash = a.getAttribute('href').slice(DOCS_ROUTE.length)
      if (location.hash === hash) document.getElementById(hash.slice(1))?.scrollIntoView()
      else location.hash = hash
    })
  }
  const tellEditor = () => inEditor && window.parent.postMessage({ manualSection: location.hash }, location.origin)
  window.addEventListener('hashchange', tellEditor)
})()
