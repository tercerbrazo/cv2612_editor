// Questions users really asked, each pinned to the tutorial passage that answers it: the passage
// must exist and still say the phrases that make it an answer. They were asked in Spanish: read that page.
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'

const raw = readFileSync(
  new URL('./manual-questions.json', import.meta.url),
  'utf8',
)
const questions = JSON.parse(raw)
const html = readFileSync(
  new URL('../public/manual-doc.es.html', import.meta.url),
  'utf8',
)

assert.equal(
  questions.length,
  (raw.match(/"q":/g) ?? []).length,
  'manual-questions.json parsed to a different number of entries than it has "q" keys',
)

// the element whose id is `id`, up to its matching close tag
const element = (id) => {
  const open = html.match(new RegExp(`<(\\w+)\\b[^>]*\\sid="${id}"[^>]*>`))
  if (!open) return null
  const tag = open[1]
  const re = new RegExp(`<(/?)${tag}\\b[^>]*>`, 'g')
  re.lastIndex = open.index + open[0].length
  let depth = 1
  for (let m = re.exec(html); m; m = re.exec(html)) {
    depth += m[1] ? -1 : 1
    if (!depth) return html.slice(open.index, m.index)
  }
  return null
}
const text = (h) =>
  h
    .replace(/<[^>]+>/g, '')
    .replace(/&nbsp;/g, ' ')
    .replace(/\s+/g, ' ')

for (const { q, anchor, must } of questions) {
  assert.ok(
    q && anchor && Array.isArray(must) && must.length >= 1 && must.length <= 3,
    `malformed entry: ${JSON.stringify({ q, anchor, must })}`,
  )
  const el = element(anchor)
  assert.ok(el, `«${q}»: no element with id="${anchor}" in the tutorial`)
  const said = text(el)
  for (const phrase of must)
    assert.ok(
      said.includes(phrase),
      `«${q}»: #${anchor} no longer says "${phrase}": ${said.slice(0, 300)}`,
    )
}
const notes = questions.filter((e) => e.note)
for (const e of notes) console.log(`  note: «${e.q}»: ${e.note}`)
console.log(
  `ok - manual questions: ${questions.length} questions, ${questions.reduce((n, e) => n + e.must.length, 0)} phrases found in their passages, ${notes.length} with a note`,
)
