// gen-docs-en.mjs [--check | --write | --missing]: the Spanish page with each text block swapped for
// its i18n/<page>.en.json entry; ids, data-fw facts and scripts stay the same bytes.
import assert from 'node:assert/strict'
import { readFileSync, writeFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'

const ROOT = fileURLToPath(new URL('../', import.meta.url))
// Spanish an English page must not show: its letters, and words English never uses
export const SPANISH =
  /[áéíóúñ¿¡]|\b(?:de|la|el|que|los|las|con|para|por|una|del|sin|perilla|escena|voz|voces)\b/i
export const PAGES = ['manual-doc', 'changelog-doc']
export const sourceFile = (page) => `${ROOT}public/${page}.html`
export const englishFile = (page) => `${ROOT}public/${page}.en.html`
export const tableFile = (page) => `${ROOT}i18n/${page}.en.json`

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
const FW_DATA =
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
// any lowercase letter outside a fact needs an entry, "El LED" and "mm" too; "MONO" and "A4 = 440" do not
export const needsWords = (s) => /[a-záéíóúñü]/.test(decode(blankFacts(s)))
// a block with no words only changes its number format: "0,5" -> "0.5", "16/12/2026" -> "2026-12-16"
export const enNumbers = (s) =>
  s
    .replace(/(\d),(\d)/g, '$1.$2')
    .replace(
      /\b(\d{1,2})\/(\d{1,2})\/(\d{4})\b/g,
      (_, d, m, y) => `${y}-${m.padStart(2, '0')}-${d.padStart(2, '0')}`,
    )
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
    const words = needsWords(raw)
    if (words || enNumbers(raw) !== raw)
      out.push({ start, end, raw, key: blankFacts(raw), words })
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

function fwDataStrings(json) {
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

// The English page and what stops it: keys with no entry, entries no key uses, entries that change tags.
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
    let en = b.words ? look(b.key) : enNumbers(b.key)
    if (en === null) en = b.key
    else if (JSON.stringify(tagsOf(en)) !== JSON.stringify(tagsOf(b.key)))
      bad.push(
        `${JSON.stringify(b.key.slice(0, 80))}: its English has other tags than the Spanish (data-ctl, .ui, links and facts must stay)`,
      )
    const facts = new Map(
      [...b.raw.matchAll(FACT)].map((m) => [m[1], enNumbers(m[2])]),
    )
    en = en.replace(
      FACT,
      (_, open, _v, close) => open + facts.get(open) + close,
    )
    out += html.slice(at, b.start) + en
    at = b.end
  }
  out += html.slice(at)
  out = out.replace(/<[^>]+>/g, (tag) =>
    tag.startsWith('<script') || tag.startsWith('<style')
      ? tag
      : tag.replace(TEXT_ATTR, (whole, a, v, z) => {
          if (!needsWords(v)) return whole
          const en = look(v)
          return en === null ? whole : a + en + z
        }),
  )
  const fw = FW_DATA.exec(out)
  if (fw) {
    let json = fw[2]
    for (const s of fwDataStrings(json)) {
      const en = look(s)
      if (en !== null)
        json = json.replaceAll(JSON.stringify(s), JSON.stringify(en))
    }
    JSON.parse(json)
    out = out.replace(FW_DATA, (_, a, _j, z) => a + json + z)
  }
  out = out.replace(/<html lang="es">/, '<html lang="en">')
  const unused = Object.keys(table).filter((k) => !used.has(k))
  return { out, missing: [...new Set(missing)], unused, bad }
}

const readTable = (page) => JSON.parse(readFileSync(tableFile(page), 'utf8'))

function main(mode) {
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
        (k) => `${page}: no English for ${JSON.stringify(k.slice(0, 100))}`,
      ),
      ...unused.map(
        (k) =>
          `${page}: i18n entry matches no Spanish text (changed or removed?): ${JSON.stringify(k.slice(0, 100))}`,
      ),
      ...bad.map((b) => `${page}: ${b}`),
    ]
    if (problems.length) {
      failed++
      console.error(problems.join('\n'))
      continue
    }
    if (mode === '--write') {
      writeFileSync(englishFile(page), out)
      console.log(
        `${page}.en.html: written, ${Object.keys(table).length} entries`,
      )
      continue
    }
    let have = ''
    try {
      have = readFileSync(englishFile(page), 'utf8')
    } catch {}
    if (have !== out) {
      failed++
      console.error(
        `public/${page}.en.html is stale: run node scripts/gen-docs-en.mjs --write`,
      )
    } else
      console.log(
        `${page}.en.html: ${Object.keys(table).length} entries, matches its Spanish source`,
      )
  }
  if (failed) process.exit(1)
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const mode = process.argv[2] ?? '--check'
  assert.ok(
    ['--check', '--write', '--missing'].includes(mode),
    'usage: gen-docs-en.mjs [--check | --write | --missing]',
  )
  main(mode)
}
