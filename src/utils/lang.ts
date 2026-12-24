// The language of the pages the editor shows (tutorial, release notes); the editor's own UI is English.
// Pure: scripts/test-lang.mjs runs exactly this code.
export const LANGS = ['es', 'en'] as const
export type Lang = (typeof LANGS)[number]
// a browser in neither language gets English
export const FALLBACK_LANG: Lang = 'en'

// each in its own language, no flags (NN/g, language selectors)
export const LANG_NAME: Record<Lang, string> = { es: 'Español', en: 'English' }

// every string the editor shows in both languages; a key without both does not compile
const TEXT = {
  languageGroup: { es: 'Idioma de la ayuda', en: 'Help language' },
  languageHint: {
    es: 'Idioma del tutorial y de las novedades; el editor sigue en inglés',
    en: 'Language of the tutorial and the release notes; the editor stays in English',
  },
} as const satisfies Record<string, Record<Lang, string>>
export type TextKey = keyof typeof TEXT
export const text = (key: TextKey, lang: Lang): string => TEXT[key][lang]

const isLang = (v: unknown): v is Lang => LANGS.includes(v as Lang)

// the saved choice, else the first browser language that is one of ours, else the fallback
export function pickLang(
  saved: string | null,
  browser: readonly string[],
): Lang {
  if (isLang(saved)) return saved
  for (const tag of browser) {
    const primary = tag.toLowerCase().split('-')[0]
    if (isLang(primary)) return primary
  }
  return FALLBACK_LANG
}

// the Spanish page is the source; the English one sits beside it as <name>.en.html (scripts/gen-docs-en.mjs)
export function docFile(file: string, lang: Lang): string {
  // scripts call this untyped: a missing language must not quietly pick the English page
  if (!isLang(lang)) throw new Error(`docFile(${file}): no language`)
  return lang === 'es' ? file : file.replace(/\.html$/, '.en.html')
}
