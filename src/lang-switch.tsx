import React from 'react'
import { proxy, useSnapshot } from 'valtio'
import {
  docFile,
  LANG_NAME,
  LANGS,
  type Lang,
  pickLang,
  text,
} from './utils/lang'
import { readItem, STORAGE_KEY, writeItem } from './utils/storage'

export const langUi = proxy<{ lang: Lang }>({
  lang: pickLang(readItem(STORAGE_KEY.lang), navigator.languages ?? []),
})

export const useDocFile = (file: string): string =>
  docFile(file, useSnapshot(langUi).lang)

// the last items of the tab bar: the language of the tutorial and the release notes
export const LangSwitch = () => {
  const { lang } = useSnapshot(langUi)
  return (
    <fieldset
      className="lang-switch"
      aria-label={text('languageGroup', lang)}
      title={text('languageHint', lang)}
    >
      {LANGS.map((l) => (
        <button
          key={l}
          type="button"
          lang={l}
          aria-pressed={l === lang}
          className={l === lang ? 'active' : ''}
          onClick={() => {
            langUi.lang = l
            writeItem(STORAGE_KEY.lang, l)
          }}
        >
          {LANG_NAME[l]}
        </button>
      ))}
    </fieldset>
  )
}
