// The language pair reloads the tutorial at its section; English pages show no Spanish, labs played;

// no bar overflows. SHOTS_DIR=dir keeps screenshots of the editor and the tutorial per language.
import assert from 'node:assert/strict'
import { readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { CHANGELOG_FILE } from '../src/flasher/firmwareCatalog.ts'
import { MANUAL_FILE, MANUAL_PATH } from '../src/use-hash-view.ts'
import { docFile, LANG_NAME, LANGS } from '../src/utils/lang.ts'
import { STORAGE_KEY } from '../src/utils/storage.ts'
import { startBrowser, until } from './browser-harness.mjs'
import { SPANISH } from './gen-docs-en.mjs'

const b = await startBrowser({
  port: Number(process.env.BROWSER_TEST_PORT) || 4626,
})
const { js, cdp } = b
const SHOTS = process.env.SHOTS_DIR
const SECTION = '#modes'
// a Spanish word may stand in an English page only as a language name
const ALLOWED = [LANG_NAME.es]

const shot = async (name) => {
  if (!SHOTS) return
  const { data } = await cdp('Page.captureScreenshot', { format: 'png' })
  writeFileSync(join(SHOTS, `${name}.png`), Buffer.from(data, 'base64'))
}
const frame = `document.querySelector('iframe.manual-frame')?.contentWindow`

await cdp('Page.navigate', { url: `${b.origin}/` })
await until('the editor', () =>
  js(`!!document.querySelector('nav.view-tabs') || null`),
)
assert.match(
  await js('navigator.language'),
  /^es/,
  'the harness pins the browser to Spanish, the pages the other suites read',
)
await js(`localStorage.removeItem(${JSON.stringify(STORAGE_KEY.lang)})`)

// the bars: nothing sticks out of them, nothing wraps out of its row
const overflow = () =>
  js(`(() => {
    const out = []
    for (const bar of document.querySelectorAll('nav.view-tabs, nav.section-bar, .midi-panel nav')) {
      const r = bar.getBoundingClientRect()
      if (bar.scrollWidth > bar.clientWidth + 1) out.push(bar.className + ': scrolls ' + bar.scrollWidth + ' > ' + bar.clientWidth)
      for (const c of bar.querySelectorAll('a, button, span, select')) {
        const q = c.getBoundingClientRect()
        if (!q.width) continue
        if (q.left < r.left - 1 || q.right > r.right + 1 || q.top < r.top - 1 || q.bottom > r.bottom + 1)
          out.push(bar.className + ' > ' + (c.textContent.trim() || c.className) + ': outside its bar')
      }
    }
    return out
  })()`)

const spanishIn = (doc) =>
  js(`(() => {
    const d = ${doc}.document, re = ${SPANISH}, allowed = ${JSON.stringify(ALLOWED)}
    const out = []
    const walk = d.createTreeWalker(d.body, NodeFilter.SHOW_TEXT)
    for (let n = walk.nextNode(); n; n = walk.nextNode()) {
      const el = n.parentElement
      if (!el || el.closest('script, style, [hidden]') || !el.getClientRects().length) continue
      let t = n.data
      for (const a of allowed) t = t.replaceAll(a, '')
      if (re.test(t)) out.push(t.trim().slice(0, 80))
    }
    for (const el of d.querySelectorAll('[aria-label], [title], [alt], [placeholder]'))
      for (const a of ['aria-label', 'title', 'alt', 'placeholder']) {
        const v = el.getAttribute(a)
        if (v && re.test(v)) out.push('@' + a + ': ' + v.slice(0, 80))
      }
    if (/⚠/.test(d.body.innerText)) out.push('a ⚠ missing-name marker')
    return [...new Set(out)]
  })()`)

// every control of the labs that only changes what they show, so their texts all get drawn
const playLabs = (doc) =>
  js(`(async () => {
    const d = ${doc}.document
    const played = []
    for (const lab of d.querySelectorAll('.lab')) {
      let n = 0
      for (const btn of lab.querySelectorAll('button:not([disabled])')) { btn.click(); n++; await new Promise((r) => setTimeout(r, 30)) }
      for (const r of lab.querySelectorAll('input[type=range]')) {
        for (let v = +r.min; v <= +r.max; v += +r.step || 1) { r.value = v; r.dispatchEvent(new Event('input', { bubbles: true })) }
        n++
      }
      played.push(n)
    }
    return played
  })()`)

const problems = []
let labClicks = []
for (const lang of LANGS) {
  // the tab bar's pair, from wherever the tutorial is: it reloads at the same section
  await cdp('Page.navigate', { url: `${b.origin}${MANUAL_PATH}${SECTION}` })
  await until('the tutorial tab', () => js(`!!(${frame}) || null`))
  await js(
    `document.querySelector('.lang-switch button[lang="${lang}"]').click()`,
  )
  const want = docFile(MANUAL_FILE, lang)
  await until(`the ${lang} tutorial at ${SECTION}`, () =>
    js(
      `(() => { const w = ${frame}; return (w?.location.pathname === ${JSON.stringify(want)} && w.location.hash === ${JSON.stringify(SECTION)} && w.document.readyState === 'complete' && w.document.documentElement.lang) || null })()`,
    ),
  ).then((htmlLang) => assert.equal(htmlLang, lang))
  assert.equal(
    await js(`localStorage.getItem(${JSON.stringify(STORAGE_KEY.lang)})`),
    lang,
    'the choice is saved',
  )
  assert.deepEqual(
    await js(
      `[...document.querySelectorAll('.lang-switch button')].map((x) => x.getAttribute('aria-pressed'))`,
    ),
    LANGS.map((l) => String(l === lang)),
  )
  assert.equal(
    await js(
      `getComputedStyle(${frame}.document.querySelector('nav.toc .langs')).display`,
    ),
    'none',
    'inside the editor the tutorial hides its own language links',
  )
  await shot(`tutorial-${lang}`)
  // a reload keeps it
  await cdp('Page.reload')
  await until('the tutorial after a reload', () =>
    js(`(${frame}?.location.pathname === ${JSON.stringify(want)}) || null`),
  )
  if (lang === 'en') {
    await until('the labs', () =>
      js(`(${frame}.document.readyState === 'complete') || null`),
    )
    labClicks = await playLabs(frame)
    problems.push(...(await spanishIn(frame)).map((t) => `tutorial: ${t}`))
  }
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
      problems.push(
        ...(await overflow()).map((o) => `${lang} ${tab} ${width}px: ${o}`),
      )
      if (width === 1400 && tab === '/') await shot(`editor-${lang}`)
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
  if (lang === 'en')
    problems.push(
      ...(await spanishIn('window')).map((t) => `release notes: ${t}`),
    )
}
// counted from the source, not the page: a lab the page did not render shows up as missing
const LABS = (
  readFileSync(
    new URL('../public/manual-doc.html', import.meta.url),
    'utf8',
  ).match(/class="lab"/g) ?? []
).length
assert.equal(
  labClicks.length,
  LABS,
  `played ${labClicks.length} of ${LABS} labs`,
)
assert.ok(
  labClicks.every((n) => n > 0),
  `a lab with no control played: ${labClicks}`,
)
assert.deepEqual(problems, [], problems.join('\n'))
assert.deepEqual(b.exceptions, [], `page errors: ${b.exceptions.join(' | ')}`)
console.log(
  `ok - ${LANGS.join(', ')}: the language pair reloads the tutorial at its section and is saved; the English tutorial (after ${labClicks.reduce((a, n) => a + n, 0)} controls in ${LABS} labs) and release notes show no Spanish; no bar overflows at 1400 and 1000 px`,
)
await b.close()
process.exit(0)
