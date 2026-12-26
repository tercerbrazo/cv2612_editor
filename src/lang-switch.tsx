import React from 'react'
import { proxy, useSnapshot } from 'valtio'
import {
  docFile,
  LANG_CODE,
  LANG_NAME,
  LANGS,
  type Lang,
  pickLang,
  text,
} from './utils/lang'
import { readItem, STORAGE_KEY, writeItem } from './utils/storage'

export const langUi = proxy<{ lang: Lang }>({
  lang: pickLang(readItem(STORAGE_KEY.lang)),
})

export const useDocFile = (file: string): string =>
  docFile(file, useSnapshot(langUi).lang)

const choose = (l: Lang) => {
  langUi.lang = l
  writeItem(STORAGE_KEY.lang, l)
}

// native radios: one tab stop on the checked one, the arrows move and select (APG radio group)
export const LangSwitch = () => {
  const { lang } = useSnapshot(langUi)
  return (
    <fieldset
      className="lang-switch"
      aria-label={text('languageGroup', lang)}
      title={text('languageHint', lang)}
    >
      {LANGS.map((l) => (
        <label key={l} lang={l} className={l === lang ? 'active' : undefined}>
          <input
            type="radio"
            name="help-lang"
            value={l}
            checked={l === lang}
            aria-label={LANG_NAME[l]}
            onChange={() => choose(l)}
          />
          {LANG_CODE[l]}
        </label>
      ))}
    </fieldset>
  )
}
