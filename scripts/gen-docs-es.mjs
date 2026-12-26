// gen-docs-es.mjs [--check | --write | --missing]: the English page with each text block swapped for
// its i18n/<page>.es.json entry; ids, data-fw facts, fw-data and scripts stay the same bytes.
import assert from 'node:assert/strict'
import { readFileSync, writeFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'

const ROOT = fileURLToPath(new URL('../', import.meta.url))
// Spanish the English page must not show: its letters, and words English never uses
export const SPANISH =
  /[áéíóúñ¿¡]|\b(?:de|la|el|que|los|las|con|para|por|una|del|sin|perilla|escena|voz|voces)\b/i
// English the Spanish page must not show: words Spanish never uses
export const ENGLISH =
  /\b(?:the|and|with|your|you|this|that|which|when|from|into|are|is|of)\b/i
export const PAGES = ['manual-doc', 'changelog-doc']
export const sourceFile = (page) => `${ROOT}public/${page}.html`
export const spanishFile = (page) => `${ROOT}public/${page}.es.html`
export const tableFile = (page) => `${ROOT}i18n/${page}.es.json`
// the MIDI chart's strings in fw-data come from the firmware in Spanish; the English page reads these
export const FW_EN_FILE = `${ROOT}public/manual-doc/fw-en.js`

const TOKEN =
  /<!--[\s\S]*?-->|<(script|style)\b[^>]*>[\s\S]*?<\/\1>|<[^>]+>|[^<]+/gi
const INLINE = new Set(
  'a abbr b br code em i img kbd mark q s small span strong sub sup tspan u wbr'.split(
    ' ',
  ),
)
const TEXT_ATTR = /(\s(?:alt|aria-label|title|placeholder)=")([^"]*)(")/g
const FACT = /(<span data-fw="[a-z-]+">)([\s\S]*?)(<\/span>)/g
// fw-data strings the page shows as prose (the MIDI chart); the rest are names and numbers
export const FW_DATA =
  /(<script id="fw-data" type="application\/json">)([\s\S]*?)(<\/script>)/
const FW_PROSE = new Set(['es', 'msg', 'range', 'value'])

const tagName = (tok) => /^<\/?([a-z0-9-]+)/i.exec(tok)?.[1].toLowerCase()
const isText = (tok) => tok[0] !== '<'
const blankFacts = (s) => s.replace(FACT, '$1$3')
const decode = (s) =>
  s
    .replace(/<[^>]*>/g, '')
    .replace(/&nbsp;/g, ' ')
    .replace(/&[a-z]+;|&#\d+;/g, '·')
// any lowercase letter outside a fact needs an entry, "The LED" and "mm" too; "MONO" and "A4 = 440" do not
export const needsWords = (s) => /[a-záéíóúñü]/.test(decode(blankFacts(s)))
// a block with no words needs an entry only if Spanish could write its numbers otherwise: "0.5", "2026-12-16"
export const hasNumberFormat = (s) =>
  /\d\.\d|\b\d{4}-\d{2}-\d{2}\b/.test(decode(blankFacts(s)))
const tagsOf = (s) => (blankFacts(s).match(/<[^>]+>/g) ?? []).sort()

// Text blocks: maximal runs of text and inline tags; a block tag, a script or a comment ends one.
export function blocks(html) {
  const out = []
  let run = []
  const flush = () => {
    const toks = run
    run = []
    let a = 0
    let b = toks.length
    while (a < b && isText(toks[a].t) && !toks[a].t.trim()) a++
    while (b > a && isText(toks[b - 1].t) && !toks[b - 1].t.trim()) b--
    if (a === b) return
    const start = toks[a].i
    const end = toks[b - 1].i + toks[b - 1].t.length
    const raw = html.slice(start, end)
    if (needsWords(raw) || hasNumberFormat(raw))
      out.push({ start, end, raw, key: blankFacts(raw) })
  }
  for (const m of html.matchAll(TOKEN)) {
    const t = m[0]
    const inline = isText(t) || (!t.startsWith('<!') && INLINE.has(tagName(t)))
    if (inline && !m[1]) run.push({ t, i: m.index })
    else flush()
  }
  flush()
  return out
}

export function fwDataStrings(json) {
  const found = []
  const walk = (x, key) => {
    if (Array.isArray(x)) for (const v of x) walk(v, key)
    else if (x && typeof x === 'object')
      for (const [k, v] of Object.entries(x)) walk(v, k)
    else if (typeof x === 'string' && FW_PROSE.has(key) && needsWords(x))
      found.push(x)
  }
  walk(JSON.parse(json))
  return [...new Set(found)]
}

// The Spanish page and what stops it: keys with no entry, entries no key uses, entries that change tags.
export function build(html, table) {
  const missing = []
  const bad = []
  const used = new Set()
  const look = (key) => {
    if (!Object.hasOwn(table, key) || !table[key]) {
      missing.push(key)
      return null
    }
    used.add(key)
    return table[key]
  }
  let out = ''
  let at = 0
  for (const b of blocks(html)) {
    let es = look(b.key)
    if (es === null) es = b.key
    else if (JSON.stringify(tagsOf(es)) !== JSON.stringify(tagsOf(b.key)))
      bad.push(
        `${JSON.stringify(b.key.slice(0, 80))}: its Spanish has other tags than the English (data-ctl, .ui, links and facts must stay)`,
      )
    // the firmware writes its facts in Spanish number format: they go across as they are
    const facts = new Map([...b.raw.matchAll(FACT)].map((m) => [m[1], m[2]]))
    es = es.replace(
      FACT,
      (_, open, _v, close) => open + facts.get(open) + close,
    )
    out += html.slice(at, b.start) + es
    at = b.end
  }
  out += html.slice(at)
  out = out.replace(/<[^>]+>/g, (tag) =>
    tag.startsWith('<script') || tag.startsWith('<style')
      ? tag
      : tag.replace(TEXT_ATTR, (whole, a, v, z) => {
          if (!needsWords(v)) return whole
          const es = look(v)
          return es === null ? whole : a + es + z
        }),
  )
  if (!out.includes('<html lang="en">'))
    bad.push('the English source has no <html lang="en">')
  out = out.replace('<html lang="en">', '<html lang="es">')
  const unused = Object.keys(table).filter((k) => !used.has(k))
  return { out, missing: [...new Set(missing)], unused, bad }
}

const readTable = (page) => JSON.parse(readFileSync(tableFile(page), 'utf8'))

// fw-en.js against the page's fw-data: an English for each chart string, none for a string it lacks
export async function fwProblems() {
  const html = readFileSync(sourceFile('manual-doc'), 'utf8')
  const fw = FW_DATA.exec(html)
  if (!fw) return ['manual-doc.html has no fw-data']
  const { FW_EN } = await import(FW_EN_FILE)
  const want = fwDataStrings(fw[2])
  if (want.length < 50)
    return [`fw-data shows only ${want.length} chart strings`]
  return [
    ...want
      .filter((s) => !FW_EN[s])
      .map(
        (s) => `fw-en.js: no English for the firmware's ${JSON.stringify(s)}`,
      ),
    ...Object.keys(FW_EN)
      .filter((s) => !want.includes(s))
      .map((s) => `fw-en.js: ${JSON.stringify(s)} is in no fw-data string`),
  ]
}

async function main(mode) {
  let failed = 0
  for (const page of PAGES) {
    const html = readFileSync(sourceFile(page), 'utf8')
    const table = readTable(page)
    const { out, missing, unused, bad } = build(html, table)
    if (mode === '--missing') {
      console.log(
        JSON.stringify(
          Object.fromEntries(missing.map((k) => [k, ''])),
          null,
          1,
        ),
      )
      continue
    }
    const problems = [
      ...missing.map(
        (k) => `${page}: no Spanish for ${JSON.stringify(k.slice(0, 100))}`,
      ),
      ...unused.map(
        (k) =>
          `${page}: i18n entry matches no English text (changed or removed?): ${JSON.stringify(k.slice(0, 100))}`,
      ),
      ...bad.map((b) => `${page}: ${b}`),
    ]
    if (problems.length) {
      failed++
      console.error(problems.join('\n'))
      continue
    }
    if (mode === '--write') {
      writeFileSync(spanishFile(page), out)
      console.log(
        `${page}.es.html: written, ${Object.keys(table).length} entries`,
      )
      continue
    }
    let have = ''
    try {
      have = readFileSync(spanishFile(page), 'utf8')
    } catch {}
    if (have !== out) {
      failed++
      console.error(
        `public/${page}.es.html is stale: run node scripts/gen-docs-es.mjs --write`,
      )
    } else
      console.log(
        `${page}.es.html: ${Object.keys(table).length} entries, matches its English source`,
      )
  }
  const fw = await fwProblems()
  if (fw.length) {
    failed++
    console.error(fw.join('\n'))
  } else console.log('fw-en.js: English for every MIDI chart string in fw-data')
  if (failed) process.exit(1)
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const mode = process.argv[2] ?? '--check'
  assert.ok(
    ['--check', '--write', '--missing'].includes(mode),
    'usage: gen-docs-es.mjs [--check | --write | --missing]',
  )
  await main(mode)
}
