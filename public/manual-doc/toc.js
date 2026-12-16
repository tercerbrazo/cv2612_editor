(() => {
  // the index folds into a <details> on a phone, where it would push the page a screen down
  const fold = document.querySelector('nav.toc .toc-fold'), narrow = matchMedia('(max-width: 860px)')
  const setFold = () => (fold.open = !narrow.matches)
  narrow.addEventListener('change', setFold); setFold()
  fold.addEventListener('click', (e) => { if (e.target.closest('a') && narrow.matches) fold.open = false })
  const links = [...document.querySelectorAll('nav.toc a[href^="#"]')].filter((a) => !a.classList.contains('brand'))
  const byId = new Map(links.map((a) => [a.getAttribute('href').slice(1), a]))
  const obs = new IntersectionObserver((entries) => {
    for (const e of entries) {
      if (!e.isIntersecting) continue
      links.forEach((a) => a.classList.remove('on'))
      byId.get(e.target.id)?.classList.add('on')
    }
  }, { rootMargin: '-20% 0px -70% 0px' })
  for (const id of byId.keys()) { const t = document.getElementById(id); if (t) obs.observe(t) }
})()
