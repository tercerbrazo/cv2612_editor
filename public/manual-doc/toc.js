(() => {
  const links = [...document.querySelectorAll('nav.toc a[href^="#"]')].filter((a) => !a.classList.contains('brand'))
  const byId = new Map(links.map((a) => [a.getAttribute('href').slice(1), a]))
  const obs = new IntersectionObserver((entries) => {
    for (const e of entries) {
      if (!e.isIntersecting) continue
      links.forEach((a) => a.classList.remove('on'))
      byId.get(e.target.id)?.classList.add('on')
    }
  }, { rootMargin: '-20% 0px -70% 0px' })
  document.querySelectorAll('main section[id]').forEach((s) => obs.observe(s))
})()
