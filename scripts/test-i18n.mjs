// The English pages against i18n/glossary.json: what the glossary keeps appears unchanged, what it
// translates appears in its English form, and every UI or panel label reads the same in both languages.
import assert from 'node:assert/strict'
import { readdirSync, readFileSync } from 'node:fs'
import ts from 'typescript'
import { LANG_KEY } from '../public/manual-doc/lang.js'
import { CHANGELOG_FILE } from '../src/flasher/firmwareCatalog.ts'
import { MANUAL_FILE } from '../src/use-hash-view.ts'
import {
  docFile,
  FALLBACK_LANG,
  LANG_NAME,
  LANGS,
  pickLang,
} from '../src/utils/lang.ts'
import { STORAGE_KEY } from '../src/utils/storage.ts'
import {
  blocks,
  englishFile,
  PAGES,
  SPANISH,
  sourceFile,
  tableFile,
} from './gen-docs-en.mjs'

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

// one Spanish text and its English: what the glossary says, plus the labels the UI and panel print
export function glossaryProblems(es, en, where) {
  const bad = []
  const e = plain(es)
  const n = plain(en)
  for (const { t, re } of KEEP)
    if (re.test(e) && !re.test(n))
      bad.push(
        `${where}: keeps «${t.term}» (${t.reason}), the English lacks it: ${n.slice(0, 90)}`,
      )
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
  if (JSON.stringify(le) !== JSON.stringify(ln))
    bad.push(
      `${where}: UI/panel labels ${JSON.stringify(le)} read ${JSON.stringify(ln)} in English`,
    )
  return bad
}

// every tr('es', 'en') in the tutorial's scripts, as source text
export function trPairs(name, text) {
  const src = ts.createSourceFile(name, text, ts.ScriptTarget.Latest, true)
  const pairs = []
  const visit = (node) => {
    if (
      ts.isCallExpression(node) &&
      ts.isIdentifier(node.expression) &&
      node.expression.text === 'tr'
    ) {
      assert.equal(node.arguments.length, 2, `${name}: tr() takes ('es', 'en')`)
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
  for (const [es, en] of entries) {
    checked++
    problems.push(
      ...glossaryProblems(es, en, `${page} ${JSON.stringify(es.slice(0, 50))}`),
    )
  }
  // the English page's labels, all of them: the same list as the Spanish page's, in the same order
  const labelsOf = (s) =>
    [
      ...s.matchAll(
        /<(span|b)\b[^>]*class="(?:ui|shift)"[^>]*>([\s\S]*?)<\/\1>|data-ctl="([^"]*)"/g,
      ),
    ].map((m) => m[2] ?? m[3])
  const enHtml = readFileSync(englishFile(page), 'utf8')
  // same skeleton: ids (anchors the editor's help links open), paragraphs, links and UI refs
  for (const [what, re] of Object.entries(STRUCTURE)) {
    const es = html.match(re) ?? []
    const en = enHtml.match(re) ?? []
    assert.ok(es.length > 0, `${page}.html: no ${what} counted`)
    assert.deepEqual(
      en,
      es,
      `${page}.en.html: ${en.length} ${what}, the Spanish page ${es.length}`,
    )
    parity.push(`${page} ${what} ${es.length}=${en.length}`)
  }
  assert.deepEqual(
    labelsOf(enHtml),
    labelsOf(html),
    `${page}.en.html names other UI/panel labels than ${page}.html`,
  )
  assert.ok(keys.size > 100, `${page}: only ${keys.size} text blocks found`)
  // the same check browser-i18n runs on the rendered page, here on all of it, hidden parts included
  const shown = enHtml
    .replace(/<(script|style)\b[\s\S]*?<\/\1>|<!--[\s\S]*?-->/g, ' ')
    .replace(
      /<[^>]*\b(?:alt|aria-label|title|placeholder)="([^"]*)"[^>]*>/g,
      ' $1 ',
    )
    .replace(/<[^>]*>/g, ' ')
    .replaceAll(LANG_NAME.es, '')
  const left = [
    ...shown.matchAll(new RegExp(`.{0,30}(?:${SPANISH.source}).{0,30}`, 'gi')),
  ]
  problems.push(
    ...left.map((m) => `${page}.en.html shows Spanish: ${m[0].trim()}`),
  )
}
const DIR = new URL('public/manual-doc/', ROOT)
let pairs = 0
for (const f of readdirSync(DIR).filter((f) => f.endsWith('.js'))) {
  for (const [es, en] of trPairs(f, readFileSync(new URL(f, DIR), 'utf8'))) {
    pairs++
    problems.push(
      ...glossaryProblems(
        es,
        en,
        `${f} tr(${JSON.stringify(es.slice(0, 40))})`,
      ),
    )
  }
}
assert.ok(
  pairs > 100,
  `found only ${pairs} tr() pairs in the tutorial's scripts`,
)
assert.deepEqual(problems, [], `glossary violations:\n${problems.join('\n')}`)

// the language choice
assert.equal(
  LANG_KEY,
  STORAGE_KEY.lang,
  'the tutorial and the editor save the language under one key',
)
assert.deepEqual([...LANGS].sort(), Object.keys(LANG_NAME).sort())
assert.equal(
  pickLang('es', ['en-US']),
  'es',
  'a saved choice wins over the browser',
)
assert.equal(pickLang('en', ['es-AR']), 'en')
assert.equal(
  pickLang(null, ['es-AR', 'en']),
  'es',
  'the first browser language of ours',
)
assert.equal(pickLang(null, ['de-DE', 'en-GB', 'es']), 'en')
assert.equal(
  pickLang('fr', ['ES']),
  'es',
  'an unknown saved value is ignored; tags are case-blind',
)
assert.equal(pickLang(null, ['pt-BR']), FALLBACK_LANG)
assert.equal(pickLang(null, []), FALLBACK_LANG)
for (const file of [MANUAL_FILE, CHANGELOG_FILE]) {
  assert.equal(docFile(file, 'es'), file)
  const page = file.slice(1).replace(/\.html$/, '')
  assert.ok(
    PAGES.includes(page),
    `${file} has no English copy in gen-docs-en.mjs PAGES`,
  )
  assert.equal(
    new URL(`public${docFile(file, 'en')}`, ROOT).pathname,
    new URL(englishFile(page), 'file://').pathname,
  )
}
console.log(
  `i18n: ${parity.join(', ')}; ${terms.length} glossary terms over ${checked} translations and ${pairs} tr() pairs; labels match; language pick ok`,
)
