// Every help link's anchor is an id in each tutorial page, and every topic in the table is used in src/.
import assert from 'node:assert/strict'
import { readdirSync, readFileSync } from 'node:fs'
import { helpAnchor, MANUAL_HELP } from '../src/manual-help.ts'
import { MANUAL_FILE } from '../src/use-hash-view.ts'
import { EXCERPT_MAX, manualExcerpt } from '../src/utils/manualExcerpt.ts'

// shorter is a label or a stub, not an explanation
const MIN_EXCERPT = 40
const PUBLIC = new URL('../public/', import.meta.url)
const base = MANUAL_FILE.replace(/^\/|\.html$/g, '')
// the Spanish page and any translation of it (manual-doc.en.html): a translation must keep the ids
const pages = readdirSync(PUBLIC).filter((f) =>
  new RegExp(`^${base}(\\.[a-z]{2})?\\.html$`).test(f),
)
assert.ok(
  pages.includes(`${base}.html`),
  `public/${base}.html not found among ${pages}`,
)

const topics = Object.entries(MANUAL_HELP)
const anchored = topics.filter(([, t]) => 'anchor' in t)
assert.ok(anchored.length > 0, 'no topic in MANUAL_HELP has an anchor')
const broken = []
for (const page of pages) {
  const html = readFileSync(new URL(page, PUBLIC), 'utf8')
  for (const [topic, { anchor }] of anchored) {
    const id = anchor.slice(1)
    const n = html.split(`id="${id}"`).length - 1
    if (n !== 1) broken.push(`${page}: ${topic} → ${anchor} (${n} elements)`)
  }
}
assert.deepEqual(
  broken,
  [],
  `help links whose anchor is not exactly one element:\n${broken.join('\n')}`,
)

// each card's text: whole, plain sentences from the part, in every page; anchors counted from the table's source text
const tableText = readFileSync(
  new URL('../src/manual-help.ts', import.meta.url),
  'utf8',
)
const declared = (tableText.match(/\banchor: '#[^']+'/g) ?? []).length
const excerpts = []
const bad = []
for (const page of pages) {
  const html = readFileSync(new URL(page, PUBLIC), 'utf8')
  for (const [topic, { anchor }] of anchored) {
    const e = manualExcerpt(html, anchor.slice(1))
    const where = `${page}: ${topic} → ${anchor}`
    if (!e) bad.push(`${where}: no text`)
    else if (e.length > EXCERPT_MAX) bad.push(`${where}: ${e.length} chars`)
    else if (/[<>]|&[#a-z0-9]+;|\s{2}/i.test(e))
      bad.push(`${where}: markup left in «${e}»`)
    else if (e.length < MIN_EXCERPT) bad.push(`${where}: only «${e}»`)
    else if (!/[.!?:…)]$/.test(e)) bad.push(`${where}: cut mid-sentence «${e}»`)
    else if (e.startsWith(`${MANUAL_HELP[topic].name}:`))
      bad.push(`${where}: repeats the card title «${e}»`)
    else excerpts.push(e)
  }
}
assert.deepEqual(bad, [], `help card texts:\n${bad.join('\n')}`)
assert.equal(
  excerpts.length,
  declared * pages.length,
  `${excerpts.length} card texts for ${declared} anchors in src/manual-help.ts × ${pages.length} pages`,
)
for (const [topic, t] of topics) {
  if ('none' in t)
    assert.ok(t.none.trim(), `${topic}: a topic without an anchor says why`)
  assert.equal(
    helpAnchor(topic),
    'anchor' in t ? t.anchor : null,
    `${topic}: helpAnchor reads the table`,
  )
}

// counted from the code, not the table: literal topic props on HelpLink, Panel and MidiField
const SRC = new URL('../src/', import.meta.url)
const sources = readdirSync(SRC, { recursive: true })
  .filter((f) => /\.tsx$/.test(f))
  .map((f) => readFileSync(new URL(f, SRC), 'utf8'))
const USE =
  /<HelpLink\s+topic="([^"]+)"|<Panel\s+id="([^"]+)"|<MidiField\b[^>]*?\shelp="([^"]+)"/g
const used = sources.flatMap((text) =>
  [...text.matchAll(USE)].map((m) => m[1] ?? m[2] ?? m[3]),
)
const tags = sources.reduce(
  (n, text) =>
    n + (text.match(/<HelpLink\b|<Panel\b|<MidiField\b/g) ?? []).length,
  0,
)
// HelpLink topic={id} and topic={help} are the two forwarding sites, not uses
const forwarding = sources.reduce(
  (n, text) =>
    n + (text.match(/<HelpLink topic=\{(?:id|help)\} \/>/g) ?? []).length,
  0,
)
assert.equal(forwarding, 2, 'Panel and MidiField each forward their topic')
assert.equal(
  used.length,
  tags - forwarding,
  `${tags - forwarding} help sites in src/ but ${used.length} literal topics read: one escapes this check`,
)
assert.deepEqual(
  [...new Set(used)].toSorted(),
  used.toSorted(),
  `a topic is used twice: ${used}`,
)
assert.deepEqual(
  used.toSorted(),
  topics.map(([k]) => k).toSorted(),
  'the topics used in src/ and the MANUAL_HELP table differ',
)
const gaps = topics.filter(([, t]) => 'none' in t)
console.log(
  `ok - ${topics.length} editor sections, ${anchored.length} linked to ${pages.length} tutorial page(s): ${pages.join(', ')}; ${excerpts.length} card texts of ${MIN_EXCERPT}-${EXCERPT_MAX} chars`,
)
for (const [topic, t] of gaps) console.log(`  no link: ${topic} (${t.none})`)
