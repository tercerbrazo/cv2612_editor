// The ES/EN switch: English by default even in a Spanish browser, the choice reloads the tutorial at its
// section and is saved; each language's pages show none of the other, labs played; the header holds it.
// SHOTS_DIR=dir keeps screenshots of the header and the tutorial per language.
import assert from 'node:assert/strict'
import { readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { MANUAL_FILE, MANUAL_PATH } from '../src/use-hash-view.ts'
import {
  changelogUrl,
  DEFAULT_LANG,
  docFile,
  LANG_CODE,
  LANG_NAME,
  LANGS,
} from '../src/utils/lang.ts'
import { CHANGELOG_FILE } from '../src/utils/pages.ts'
import { STORAGE_KEY } from '../src/utils/storage.ts'
import { startBrowser, until } from './browser-harness.mjs'
import { ENGLISH, FW_DATA, SPANISH } from './gen-docs-es.mjs'

const b = await startBrowser({
  port: Number(process.env.BROWSER_TEST_PORT) || 4626,
})
const { js, cdp } = b
const SHOTS = process.env.SHOTS_DIR
const SECTION = '#modes'
const OTHER = { en: 'es', es: 'en' }
// what a page in each language must not show
const FOREIGN = { en: SPANISH, es: ENGLISH }
// the Spanish page quotes the editor's English labels in .ui, data-ctl, <b> and <i>
const QUOTED = {
  en: 'script, style, [hidden]',
  es: 'script, style, [hidden], b, i, q, code, kbd, .ui, .shift, [data-ctl], .mono',
}

const source = readFileSync(
  new URL('../public/manual-doc.html', import.meta.url),
  'utf8',
)
const fw = JSON.parse(FW_DATA.exec(source)[2])
// the chart's rows, counted from fw-data: a chart that threw renders none
const CHART = {
  'midi-perf': fw.midi.performance.length,
  'midi-settings': fw.midi.settings.length,
  'midi-patch': fw.midi.patch.length,
  'midi-commands': fw.midi.commands.length,
}
const COMMA_FACTS = (source.match(/data-fw="[a-z-]+">[^<]*\d,\d/g) ?? []).length
assert.ok(COMMA_FACTS > 0, 'the firmware writes no fact with a decimal comma')
const LABS = (source.match(/class="lab"/g) ?? []).length

const shot = async (name) => {
  if (!SHOTS) return
  const { data } = await cdp('Page.captureScreenshot', { format: 'png' })
  writeFileSync(join(SHOTS, `${name}.png`), Buffer.from(data, 'base64'))
}
const frame = `document.querySelector('iframe.manual-frame')?.contentWindow`
const switchState = () =>
  js(`(() => {
    const g = document.querySelector('.app-header .header-end > fieldset.lang-switch')
    if (!g) return null
    const radios = [...g.querySelectorAll('input[type="radio"]')]
    return {
      name: g.getAttribute('aria-label'),
      labels: [...g.querySelectorAll('label')].map((l) => l.textContent.trim()),
      names: radios.map((r) => r.getAttribute('aria-label')),
      checked: radios.filter((r) => r.checked).map((r) => r.value),
      group: new Set(radios.map((r) => r.name)).size === 1 && !!radios[0]?.name,
    }
  })()`)
const tutorialIn = (lang, hash) =>
  until(`the ${lang} tutorial${hash ? ` at ${hash}` : ''}`, () =>
    js(
      `(() => { const w = ${frame}; return (w?.location.pathname === ${JSON.stringify(docFile(MANUAL_FILE, lang))} && (${!hash} || w.location.hash === ${JSON.stringify(hash)}) && w.document.readyState === 'complete' && w.document.documentElement.lang) || null })()`,
    ),
  ).then((htmlLang) =>
    assert.equal(htmlLang, lang, `<html lang> of the ${lang} tutorial`),
  )
const saved = () =>
  js(`localStorage.getItem(${JSON.stringify(STORAGE_KEY.lang)})`)
const key = async (k, code) => {
  for (const type of ['keyDown', 'keyUp'])
    await cdp('Input.dispatchKeyEvent', {
      type,
      key: k,
      code: k,
      windowsVirtualKeyCode: code,
    })
}

// the bars: nothing sticks out of them, nothing wraps out of its row
const overflow = () =>
  js(`(() => {
    const out = []
    for (const bar of document.querySelectorAll('.app-header, nav.section-bar, .midi-panel nav')) {
      const r = bar.getBoundingClientRect()
      if (bar.scrollWidth > bar.clientWidth + 1) out.push(bar.className + ': scrolls ' + bar.scrollWidth + ' > ' + bar.clientWidth)
      for (const c of bar.querySelectorAll('a, button, label, span, select')) {
        const q = c.getBoundingClientRect()
        if (!q.width) continue
        if (q.left < r.left - 1 || q.right > r.right + 1 || q.top < r.top - 1 || q.bottom > r.bottom + 1)
          out.push(bar.className + ' > ' + (c.textContent.trim() || c.className) + ': outside its bar')
      }
    }
    return out
  })()`)

// text of the other language, and the marks a missing translation leaves
const foreignIn = (doc, lang) =>
  js(`(() => {
    const d = ${doc}.document, re = ${FOREIGN[lang]}, skip = ${JSON.stringify(QUOTED[lang])}, name = ${JSON.stringify(LANG_NAME[OTHER[lang]])}
    const out = []
    let words = 0
    const walk = d.createTreeWalker(d.body, NodeFilter.SHOW_TEXT)
    for (let n = walk.nextNode(); n; n = walk.nextNode()) {
      const el = n.parentElement
      if (!el || el.closest(skip) || !el.getClientRects().length) continue
      const t = n.data.replaceAll(name, '')
      words += t.split(/\\s+/).filter(Boolean).length
      if (re.test(t)) out.push(t.trim().slice(0, 80))
    }
    for (const el of d.querySelectorAll('[aria-label], [title], [alt], [placeholder]'))
      for (const a of ['aria-label', 'title', 'alt', 'placeholder']) {
        const v = el.getAttribute(a)
        if (v && !el.closest(skip) && re.test(v)) out.push('@' + a + ': ' + v.slice(0, 80))
      }
    // the marker config-dial.js writes for an untranslated name; a ⚠ in prose is the firmware mark
    if (d.querySelector('.missing-name')) out.push('a ⚠ missing-name marker')
    return { out: [...new Set(out)], words }
  })()`)

// a range's values per page call: each redraws the lab, a whole FM sweep takes over 15 s on a loaded machine
const SWEEP_CHUNK = 16
// every control of the labs that only changes what they show, so their texts all get drawn; one control per call,
// so a slow machine waits on one control, not on a whole lab
const playLabs = async (doc) => {
  const labs = await js(
    `[...${doc}.document.querySelectorAll('.lab')].map((l) => [l.querySelectorAll('button:not([disabled])').length, l.querySelectorAll('input[type=range]').length])`,
  )
  const played = []
  for (const [i, [buttons, ranges]] of labs.entries()) {
    const lab = `${doc}.document.querySelectorAll('.lab')[${i}]`
    for (let b = 0; b < buttons; b++)
      await js(`(async () => {
        ${lab}.querySelectorAll('button:not([disabled])')[${b}]?.click()
        await new Promise((r) => setTimeout(r, 30))
      })()`)
    for (let r = 0; r < ranges; r++) {
      const input = `${lab}.querySelectorAll('input[type=range]')[${r}]`
      const steps = await js(
        `Math.floor((+${input}.max - +${input}.min) / (+${input}.step || 1)) + 1`,
      )
      for (let k = 0; k < steps; k += SWEEP_CHUNK)
        await js(`(() => {
          const r = ${input}
          for (let k = ${k}; k < ${Math.min(k + SWEEP_CHUNK, steps)}; k++) { r.value = +r.min + k * (+r.step || 1); r.dispatchEvent(new Event('input', { bubbles: true })) }
        })()`)
    }
    played.push(buttons + ranges)
  }
  return played
}
const factsAndChart = (doc) =>
  js(`(() => {
    const d = ${doc}.document
    return {
      comma: [...d.querySelectorAll('span[data-fw]')].filter((s) => /\\d,\\d/.test(s.textContent)).length,
      rows: Object.fromEntries(${JSON.stringify(Object.keys(CHART))}.map((id) => [id, d.querySelectorAll('#' + id + ' tbody tr').length])),
    }
  })()`)

// a reload, waited out: the old page must be gone before the new one is read
const reload = async () => {
  await js('window.__stale = true')
  await cdp('Page.reload')
  await until('the reloaded editor', () =>
    js(
      `(!window.__stale && document.readyState === 'complete' && !!document.querySelector('.lang-switch')) || null`,
    ),
  )
}

const problems = []
const played = {}

// a fresh profile in a Spanish browser gets English
await cdp('Page.navigate', { url: `${b.origin}${MANUAL_PATH}${SECTION}` })
await until('the editor', () =>
  js(`!!document.querySelector('.app-header') || null`),
)
assert.match(
  await js('navigator.language'),
  /^es/,
  'the harness runs a Spanish browser: the default must not follow it',
)
await js(`localStorage.removeItem(${JSON.stringify(STORAGE_KEY.lang)})`)
await reload()
assert.equal(DEFAULT_LANG, 'en')
assert.deepEqual(
  await switchState(),
  {
    name: 'Help language',
    labels: LANGS.map((l) => LANG_CODE[l]),
    names: LANGS.map((l) => LANG_NAME[l]),
    checked: ['en'],
    group: true,
  },
  'first visit: English checked, a named group of radios ES | EN',
)
await tutorialIn('en', SECTION)
assert.equal(await saved(), null, 'the default is not written as a choice')

for (const lang of ['es', 'en']) {
  // a click on the other language: the tutorial reloads at the same section
  await cdp('Page.navigate', { url: `${b.origin}${MANUAL_PATH}${SECTION}` })
  await tutorialIn(OTHER[lang], SECTION)
  await js(
    `document.querySelector('.lang-switch input[value="${lang}"]').click()`,
  )
  await tutorialIn(lang, SECTION)
  assert.equal(await saved(), lang, 'the choice is saved')
  assert.deepEqual((await switchState()).checked, [lang])
  assert.equal(
    await js(
      `getComputedStyle(${frame}.document.querySelector('nav.toc .langs')).display`,
    ),
    'none',
    'inside the editor the tutorial hides its own language links',
  )
  // a reload keeps it
  await reload()
  await tutorialIn(lang)
  assert.deepEqual((await switchState()).checked, [lang], 'kept on reload')
  assert.equal(
    await js(
      `document.querySelector('.app-header a.app-version')?.getAttribute('href')`,
    ),
    changelogUrl(undefined, lang),
    `${lang}: the header's version links to the release notes in that language`,
  )
  await until('the labs', () =>
    js(
      `(${frame}.document.querySelectorAll('#midi-perf tbody tr').length > 0) || null`,
    ),
  ).catch(() => {})
  const fc = await factsAndChart(frame)
  assert.deepEqual(
    fc.rows,
    CHART,
    `${lang}: the MIDI chart renders every fw-data row`,
  )
  assert.equal(
    fc.comma,
    lang === 'en' ? 0 : COMMA_FACTS,
    `${lang}: firmware facts with a decimal comma`,
  )
  await shot(`tutorial-${lang}`)
  await js(`${frame}.scrollTo(0, 0)`)
  played[lang] = await playLabs(frame)
  // the labs format numbers in the page's language: 0.5 in English, 0,5 in Spanish
  const marks = await js(
    `[...${frame}.document.querySelectorAll('.lab')].flatMap((l) => (l.innerText.match(${lang === 'es' ? '/.{0,12}\\d\\.\\d.{0,8}/g' : '/.{0,12}\\d,\\d.{0,8}/g'}) ?? []).map((m) => l.id + ': ' + m))`,
  )
  problems.push(
    ...marks.map((m) => `${lang} lab number in the other format: ${m}`),
  )
  const f = await foreignIn(frame, lang)
  assert.ok(f.words > 3000, `${lang} tutorial: read only ${f.words} words`)
  problems.push(...f.out.map((t) => `${lang} tutorial: ${t}`))
  for (const width of [1400, 1000]) {
    await cdp('Emulation.setDeviceMetricsOverride', {
      width,
      height: 900,
      deviceScaleFactor: 1,
      mobile: false,
    })
    for (const tab of ['/', MANUAL_PATH, '/system']) {
      await cdp('Page.navigate', { url: `${b.origin}${tab}` })
      await until(`${tab} at ${width}`, () =>
        js(`!!document.querySelector('.lang-switch') || null`),
      )
      // the bar lays out after the fonts load: an overflow counts once it stays for 3 s
      const over = await until(
        `${tab} laid out`,
        async () => {
          const o = await overflow()
          return o.length ? null : o
        },
        3000,
      ).catch(() => overflow())
      problems.push(...over.map((o) => `${lang} ${tab} ${width}px: ${o}`))
      if (width === 1400 && tab === MANUAL_PATH) {
        await tutorialIn(lang)
        await shot(`header-${lang}`)
      }
    }
  }
  await cdp('Emulation.clearDeviceMetricsOverride')
  // the release notes, as the System tab links them
  await cdp('Page.navigate', {
    url: `${b.origin}${docFile(CHANGELOG_FILE, lang)}`,
  })
  await until('the release notes', () =>
    js(
      `(document.readyState === 'complete' && document.documentElement.lang) || null`,
    ),
  ).then((htmlLang) => assert.equal(htmlLang, lang))
  assert.equal(
    await js(
      `document.querySelector('nav.toc .langs a[aria-current]')?.hreflang`,
    ),
    lang,
    'the standalone page marks its own language',
  )
  const n = await foreignIn('window', lang)
  assert.ok(n.words > 1000, `${lang} release notes: read only ${n.words} words`)
  // right after a cut «Unreleased» is empty: no heading may stand over nothing
  const bare = await js(`(() => {
    for (const li of document.querySelectorAll('#unreleased li')) li.remove()
    const shown = (e) => e.getClientRects().length > 0
    return [...document.querySelectorAll('main h2, main h3')].filter(shown)
      .filter((h) => !h.closest('section')?.querySelector('li') || (h.tagName === 'H3' && !h.nextElementSibling?.querySelector('li')))
      .map((h) => h.textContent.trim())
  })()`)
  assert.deepEqual(
    bare,
    [],
    `${lang} release notes: these headings show over an empty list`,
  )
  problems.push(...n.out.map((t) => `${lang} release notes: ${t}`))
}

// the keyboard: one tab stop, the arrows move the choice and save it
await cdp('Page.navigate', { url: `${b.origin}${MANUAL_PATH}` })
await until('the switch', () => switchState())
await js(`document.querySelector('.lang-switch input:checked').focus()`)
for (const [k, code, want] of [
  ['ArrowLeft', 37, 'es'],
  ['ArrowRight', 39, 'en'],
  ['ArrowRight', 39, 'es'],
]) {
  await key(k, code)
  await until(
    `${k} selects ${want}`,
    async () => (await switchState()).checked[0] === want || null,
  )
  assert.equal(await saved(), want, `${k}: saved`)
  assert.equal(
    await js(`document.activeElement?.value`),
    want,
    `${k}: focus follows the choice`,
  )
  await tutorialIn(want)
}

for (const lang of LANGS)
  assert.equal(
    played[lang].length,
    LABS,
    `${lang}: played ${played[lang].length} of ${LABS} labs`,
  )
assert.ok(
  LANGS.every((l) => played[l].every((n) => n > 0)),
  `a lab with no control played: ${JSON.stringify(played)}`,
)
assert.deepEqual(problems, [], problems.join('\n'))
assert.deepEqual(b.exceptions, [], `page errors: ${b.exceptions.join(' | ')}`)
console.log(
  `ok - English by default in a Spanish browser; ES | EN radios reload the tutorial at its section, are saved, kept on reload and follow the arrows; ${LABS} labs played in each language, tutorial and release notes show none of the other language, the chart renders its ${Object.values(CHART).reduce((a, n) => a + n, 0)} rows, the ${COMMA_FACTS} comma facts read with a point in English; no bar overflows at 1400 and 1000 px`,
)
await b.close()
process.exit(0)
