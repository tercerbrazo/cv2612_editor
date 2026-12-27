// The language of the pages the editor shows (tutorial, release notes); the editor's own UI is English.
// Pure: scripts/test-i18n.mjs runs exactly this code.
export const LANGS = ['es', 'en'] as const
export type Lang = (typeof LANGS)[number]
// English is the pages' source and what a first visit gets, whatever the browser's language
export const DEFAULT_LANG: Lang = 'en'

// the switch shows the code; screen readers and the tooltip get the name, in its own language (NN/g)
export const LANG_CODE: Record<Lang, string> = { es: 'ES', en: 'EN' }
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

// the saved choice, else English
export const pickLang = (saved: string | null): Lang =>
  isLang(saved) ? saved : DEFAULT_LANG

import { CHANGELOG_FILE } from './pages.ts'

// the English page is the source; the Spanish one sits beside it as <name>.es.html (scripts/gen-docs-es.mjs)
export function docFile(file: string, lang: Lang): string {
  // scripts call this untyped: a missing language must not quietly pick a page
  if (!isLang(lang)) throw new Error(`docFile(${file}): no language`)
  return lang === 'en' ? file : file.replace(/\.html$/, '.es.html')
}

// every link to the changelog goes through here: no version = the top of the page
export const changelogUrl = (version: string | undefined, lang: Lang): string =>
  `${docFile(CHANGELOG_FILE, lang)}${version ? `#${version}` : ''}`
