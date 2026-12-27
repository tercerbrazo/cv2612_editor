// The page's language, from <html lang>: the Spanish copy (manual-doc.es.html) runs these same scripts.
export const LANG = globalThis.document?.documentElement.lang === 'es' ? 'es' : 'en'
export const tr = (en, es) => (LANG === 'es' ? es : en)
// the firmware writes its facts with a decimal comma (gen_manual_data.py)
if (LANG === 'en')
  for (const s of globalThis.document?.querySelectorAll('span[data-fw]') ?? [])
    s.textContent = s.textContent.replace(/(\d),(\d)/g, '$1.$2')
// the editor reads the same key (src/utils/storage.ts) to open the tutorial in this language
export const LANG_KEY = 'cv2612.lang'
for (const a of globalThis.document?.querySelectorAll('a[hreflang]') ?? []) {
  if (a.hreflang === LANG) a.setAttribute('aria-current', 'page')
  a.addEventListener('click', () => {
    try {
      localStorage.setItem(LANG_KEY, a.hreflang)
    } catch {}
  })
}
