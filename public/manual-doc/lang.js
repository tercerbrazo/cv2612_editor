// The page's language, from <html lang>: the English copy (manual-doc.en.html) runs these same scripts.
export const LANG = globalThis.document?.documentElement.lang === 'en' ? 'en' : 'es'
export const tr = (es, en) => (LANG === 'en' ? en : es)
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
