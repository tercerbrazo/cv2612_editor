// The Spanish pages against their English sources and i18n/glossary.json: what the glossary keeps appears
// unchanged, what it translates appears in each language's form, every UI or panel label reads the same in both.
import assert from 'node:assert/strict'
import { readdirSync, readFileSync } from 'node:fs'
import ts from 'typescript'
import { LANG_KEY } from '../public/manual-doc/lang.js'
import { MANUAL_FILE } from '../src/use-hash-view.ts'
import {
  DEFAULT_LANG,
  docFile,
  LANG_CODE,
  LANG_NAME,
  LANGS,
  pickLang,
} from '../src/utils/lang.ts'
import { MORPH_UI_TEXT, UI_ES } from '../src/utils/morphOptions.ts'
import { CHANGELOG_FILE } from '../src/utils/pages.ts'
import { STORAGE_KEY } from '../src/utils/storage.ts'
import {
  blocks,
  build,
  ENGLISH,
  FW_EN_FILE,
  PAGES,
  SPANISH,
  sourceFile,
  spanishFile,
  tableFile,
} from './gen-docs-es.mjs'

const ROOT = new URL('../', import.meta.url)
const { terms } = JSON.parse(
  readFileSync(new URL('i18n/glossary.json', ROOT), 'utf8'),
)

// the glossary itself
assert.ok(terms.length >= 50, `the glossary has only ${terms.length} terms`)
for (const t of terms) {
  assert.ok(
    ['keep', 'translate'].includes(t.rule),
    `${t.term}: rule is keep or translate`,
  )
  for (const f of ['term', 'en', 'es', 'reason'])
    assert.ok(typeof t[f] === 'string' && t[f], `${t.term}: no ${f}`)
  if (t.rule === 'keep')
    assert.equal(t.en, t.es, `${t.term}: a kept term reads the same in both`)
}
assert.equal(
  new Set(terms.map((t) => t.term)).size,
  terms.length,
  'a term is in the glossary twice',
)

const plain = (s) =>
  s
    .replace(/<[^>]*>/g, ' ')
    .replace(/&nbsp;/g, ' ')
    .replace(/\s+/g, ' ')
const esc = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
const word = (alts, flags) =>
  new RegExp(
    `(?<![\\p{L}\\p{N}])(?:${alts.split('|').map(esc).join('|')})(?![\\p{L}\\p{N}])`,
    flags,
  )
// English plurals and verb forms: "scene" also matches "scenes", "voice" "voices"
const stem = (alts) =>
  new RegExp(`(?<![\\p{L}])(?:${alts.split('|').map(esc).join('|')})`, 'iu')
const KEEP = terms
  .filter((t) => t.rule === 'keep' && t.term.length > 1)
  .map((t) => ({ t, re: word(t.term, 'u') }))
const TRANSLATE = terms
  .filter((t) => t.rule === 'translate')
  .map((t) => ({ t, es: word(t.es, 'iu'), en: stem(t.en) }))

// a kept word the English uses as a plain noun, which the Spanish translates: [term, English block start]
const KEEP_AS_NOUN = [['Library', 'Library rows']]
const asNoun = new Set()

// one Spanish text and its English: what the glossary says, plus the labels the UI and panel print
export function glossaryProblems(es, en, where) {
  const bad = []
  const e = plain(es)
  const n = plain(en)
  for (const { t, re } of KEEP) {
    if (re.test(e) && !re.test(n))
      bad.push(
        `${where}: keeps «${t.term}» (${t.reason}), the English lacks it: ${n.slice(0, 90)}`,
      )
    // the Spanish is the translation: a kept term of the English must survive it
    const own = KEEP_AS_NOUN.find(
      ([term, start]) => term === t.term && n.trim().startsWith(start),
    )
    if (re.test(n) && !re.test(e)) {
      if (own) asNoun.add(own)
      else
        bad.push(
          `${where}: keeps «${t.term}» (${t.reason}), the Spanish lacks it: ${e.slice(0, 90)}`,
        )
    }
  }
  for (const { t, es: re, en: want } of TRANSLATE)
    if (re.test(e) && !want.test(n))
      bad.push(
        `${where}: «${e.match(re)[0]}» is «${t.en}» in English: ${n.slice(0, 90)}`,
      )
  const labels = (s) =>
    [
      ...s.matchAll(
        /<(span|b|button)\b[^>]*(?:class="(?:ui|shift)"|data-ctl="[^"]*")[^>]*>([\s\S]*?)<\/\1>/g,
      ),
    ]
      .map((m) => m[2])
      .sort()
  const le = labels(es)
  const ln = labels(en)
    .map((l) => UI_ES.get(l) ?? l)
    .sort()
  if (JSON.stringify(le) !== JSON.stringify(ln))
    bad.push(
      `${where}: UI/panel labels ${JSON.stringify(le)} read ${JSON.stringify(ln)} in English`,
    )
  return bad
}

// every tr('en', 'es') in the tutorial's scripts, as source text
export function trPairs(name, text) {
  const src = ts.createSourceFile(name, text, ts.ScriptTarget.Latest, true)
  const pairs = []
  const visit = (node) => {
    if (
      ts.isCallExpression(node) &&
      ts.isIdentifier(node.expression) &&
      node.expression.text === 'tr'
    ) {
      assert.equal(node.arguments.length, 2, `${name}: tr() takes ('en', 'es')`)
      pairs.push(node.arguments.map((a) => a.getText(src).slice(1, -1)))
    }
    ts.forEachChild(node, visit)
  }
  visit(src)
  return pairs
}

const STRUCTURE = {
  ids: /\sid="[^"]*"/g,
  paragraphs: /<p\b/g,
  'internal links': /href="#[^"]*"/g,
  sections: /<(?:section|h[1-4])\b/g,
}
// the glossary's English for what it translates, as lowercase prose words (labels are capitalized)
const GLOSSARY_EN = new RegExp(
  `(?<![\\p{L}])(?:${TRANSLATE.flatMap(({ t }) => t.en.split('|'))
    .filter((w) => w === w.toLowerCase())
    .map(esc)
    .join('|')})(?:s|es)?(?![\\p{L}])`,
  'u',
)
// English the Spanish pages show on purpose: a gloss, and a settings name as the editor prints it
const ES_KEEPS_EN = ['carrier (portadora)', 'transpose y tuning']
const esKept = new Set()
const parity = []
const problems = []
let checked = 0
for (const page of PAGES) {
  const table = JSON.parse(readFileSync(tableFile(page), 'utf8'))
  const html = readFileSync(sourceFile(page), 'utf8')
  const keys = new Set(blocks(html).map((b) => b.key))
  const entries = Object.entries(table)
  assert.ok(
    entries.length > 100,
    `${page}: only ${entries.length} translations`,
  )
  for (const [en, es] of entries) {
    checked++
    problems.push(
      ...glossaryProblems(es, en, `${page} ${JSON.stringify(en.slice(0, 50))}`),
    )
  }
  // the Spanish page's labels, all of them: the same list as the English page's, in the same order
  const labelsOf = (s) =>
    [
      ...s.matchAll(
        /<(span|b)\b[^>]*class="(?:ui|shift)"[^>]*>([\s\S]*?)<\/\1>|data-ctl="([^"]*)"/g,
      ),
    ].map((m) => m[2] ?? m[3])
  // built from the table, not read from disk: an entry fails here before its page is written (docs-es: stale)
  const esHtml = build(html, table).out
  // same skeleton: ids (anchors the editor's help links open), paragraphs, links and UI refs
  for (const [what, re] of Object.entries(STRUCTURE)) {
    const en = html.match(re) ?? []
    const es = esHtml.match(re) ?? []
    assert.ok(en.length > 0, `${page}.html: no ${what} counted`)
    assert.deepEqual(
      es,
      en,
      `${page}.es.html: ${es.length} ${what}, the English page ${en.length}`,
    )
    parity.push(`${page} ${what} ${en.length}=${es.length}`)
  }
  assert.deepEqual(
    labelsOf(esHtml),
    labelsOf(html).map((l) => UI_ES.get(l) ?? l),
    `${page}.es.html names other UI/panel labels than ${page}.html`,
  )
  assert.ok(keys.size > 100, `${page}: only ${keys.size} text blocks found`)
  // the same checks browser-i18n runs on the rendered pages, here on all of them, hidden parts included
  const shown = (s, drop) =>
    drop
      .reduce((t, re) => t.replace(re, ' '), s)
      .replace(
        /<[^>]*\b(?:alt|aria-label|title|placeholder)="([^"]*)"[^>]*>/g,
        ' $1 ',
      )
      .replace(/<[^>]*>/g, ' ')
  const CODE = /<(script|style)\b[\s\S]*?<\/\1>|<!--[\s\S]*?-->/g
  // the editor's labels stay English in the Spanish page, quoted in .ui, data-ctl, <b> or <i>
  const QUOTED = [
    /<(b|i|q|code|kbd)\b[^>]*>[\s\S]*?<\/\1>/g,
    /<(span|button)\b[^>]*(?:class="(?:ui|shift)"|data-ctl="[^"]*")[^>]*>[\s\S]*?<\/\1>/g,
  ]
  const leaks = (text, re, other, label) => {
    const t = text.replaceAll(LANG_NAME[other], '')
    const words = t.split(/\s+/).filter(Boolean).length
    assert.ok(words > 500, `${label}: only ${words} words read`)
    return [
      ...t.matchAll(new RegExp(`.{0,30}(?:${re.source}).{0,30}`, 'gi')),
    ].map((m) => `${label} shows ${LANG_NAME[other]}: ${m[0].trim()}`)
  }
  const esShown = shown(esHtml, [CODE, ...QUOTED])
  problems.push(
    ...leaks(shown(html, [CODE]), SPANISH, 'es', `${page}.html`),
    ...leaks(esShown, ENGLISH, 'en', `${page}.es.html`),
  )
  // a generic word the glossary translates, left in English: "cuatro scenes"
  const unkept = KEEP.reduce(
    (t, { re }) => t.replace(new RegExp(re.source, 'gu'), ' '),
    esShown,
  )
  for (const m of unkept.matchAll(
    new RegExp(`.{0,30}(?:${GLOSSARY_EN.source}).{0,20}`, 'gu'),
  )) {
    const at = m[0].replace(/\s+/g, ' ')
    const ok = ES_KEEPS_EN.find((w) => at.includes(w))
    if (ok) esKept.add(ok)
    else
      problems.push(
        `${page}.es.html leaves a glossary word in English: ${at.trim()}`,
      )
  }
}
assert.deepEqual(
  ES_KEEPS_EN.filter((w) => !esKept.has(w)),
  [],
  'ES_KEEPS_EN lists a phrase the Spanish pages no longer show',
)
// the firmware's MIDI chart strings and their English
const { FW_EN } = await import(FW_EN_FILE)
for (const [es, en] of Object.entries(FW_EN)) {
  checked++
  problems.push(
    ...glossaryProblems(es, en, `fw-en.js ${JSON.stringify(es.slice(0, 50))}`),
  )
}
const DIR = new URL('public/manual-doc/', ROOT)
let pairs = 0
for (const f of readdirSync(DIR).filter((f) => f.endsWith('.js'))) {
  for (const [en, es] of trPairs(f, readFileSync(new URL(f, DIR), 'utf8'))) {
    pairs++
    problems.push(
      ...glossaryProblems(
        es,
        en,
        `${f} tr(${JSON.stringify(en.slice(0, 40))})`,
      ),
    )
  }
}
assert.ok(
  pairs > 100,
  `found only ${pairs} tr() pairs in the tutorial's scripts`,
)
for (const x of MORPH_UI_TEXT) {
  const at = `morph menu ${JSON.stringify(x.en.slice(0, 40))}`
  problems.push(...glossaryProblems(x.es, x.en, at))
  const unkept = KEEP.reduce(
    (t, { re }) => t.replace(new RegExp(re.source, 'gu'), ' '),
    x.es,
  )
  const left = unkept.match(GLOSSARY_EN)
  if (left)
    problems.push(`${at}: the Spanish leaves «${left[0]}» in English: ${x.es}`)
}
const uiPairs = MORPH_UI_TEXT.length
assert.ok(
  uiPairs >= 30,
  `found only ${uiPairs} bilingual strings in the morph menu`,
)
assert.deepEqual(problems, [], `glossary violations:\n${problems.join('\n')}`)
assert.deepEqual(
  KEEP_AS_NOUN.filter((x) => !asNoun.has(x)),
  [],
  'KEEP_AS_NOUN lists a block that no longer translates its kept word',
)

// the language choice
assert.equal(
  LANG_KEY,
  STORAGE_KEY.lang,
  'the tutorial and the editor save the language under one key',
)
assert.deepEqual([...LANGS].sort(), Object.keys(LANG_NAME).sort())
assert.deepEqual([...LANGS].sort(), Object.keys(LANG_CODE).sort())
assert.equal(DEFAULT_LANG, 'en', 'English is the default')
assert.equal(pickLang(null), 'en', 'no saved choice: English')
assert.equal(pickLang('es'), 'es', 'a saved choice holds')
assert.equal(pickLang('en'), 'en')
assert.equal(pickLang('fr'), 'en', 'an unknown saved value is ignored')
assert.equal(pickLang('ES'), 'en', 'only what the switch saves counts')
for (const file of [MANUAL_FILE, CHANGELOG_FILE]) {
  assert.equal(docFile(file, 'en'), file)
  const page = file.slice(1).replace(/\.html$/, '')
  assert.ok(
    PAGES.includes(page),
    `${file} has no Spanish copy in gen-docs-es.mjs PAGES`,
  )
  assert.equal(
    new URL(`public${docFile(file, 'es')}`, ROOT).pathname,
    new URL(spanishFile(page), 'file://').pathname,
  )
  assert.throws(() => docFile(file, undefined), /no language/)
}
console.log(
  `i18n: ${parity.join(', ')}; ${terms.length} glossary terms over ${checked} translations, ${pairs} tr() pairs and ${uiPairs} editor strings; labels match; language pick ok`,
)
