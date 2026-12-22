// Shareable sections: a 🔗 on every heading copies the link; the editor around the iframe mirrors the hash.
import { tr } from './lang.js'
(() => {
  const MANUAL_ROUTE = '/manual'
  const inEditor = window.parent !== window
  const linkTo = (id) => `${(inEditor ? window.parent : window).location.origin}${MANUAL_ROUTE}#${id}`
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
    a.setAttribute('aria-label', tr(`Copiar el link a «${h.textContent.trim()}»`, `Copy the link to «${h.textContent.trim()}»`))
    a.addEventListener('click', async (e) => {
      e.preventDefault()
      history.replaceState(null, '', `#${id}`)
      window.dispatchEvent(new HashChangeEvent('hashchange'))
      try {
        await navigator.clipboard.writeText(linkTo(id))
        toast(tr('Link copiado', 'Link copied'))
      } catch {
        toast(linkTo(id))
      }
    })
    h.append(a)
  }
  const tellEditor = () => inEditor && window.parent.postMessage({ manualSection: location.hash }, location.origin)
  window.addEventListener('hashchange', tellEditor)
})()
