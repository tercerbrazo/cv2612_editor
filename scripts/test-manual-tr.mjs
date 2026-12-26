// The tutorial's scripts are English with the Spanish beside it in tr('en', 'es'): a Spanish literal
// anywhere else would show in the English page, a bare English sentence in the Spanish one.
import assert from 'node:assert/strict'
import { readdirSync, readFileSync } from 'node:fs'
import ts from 'typescript'

const DIR = new URL('../public/manual-doc/', import.meta.url)
const SPANISH =
  /[áéíóúñ¿¡]|\b(de|la|el|que|los|las|con|por|para|sin|una|del|al|se|es|su|sus|cada|hasta|qué|más|nota|voz|voces|perilla|escena)\b/i
// two words of prose; markup, selectors and identifiers are not shown as text
const PROSE = /[A-Za-z]{2,} [a-z]{2,}/
const MARKUP = /[<>="#]|^[.#[]|^\s*$/
// the firmware's Spanish chart strings and their English: the one table that holds Spanish as data
const TABLE = 'fw-en.js'
// shown the same in both languages, the way the editor and the panel print them
const KEPT = {
  'Rate scaling': 'the YM2612 parameter name, as the editor shows it',
  'recipe morph': 'a level-cache key, never drawn',
}

// a literal is in tr() as its argument number `at`
const trArg = (node) => {
  let n = node
  while (n.parent && !ts.isCallExpression(n.parent)) {
    if (ts.isSourceFile(n.parent) || ts.isBlock(n.parent)) return -1
    n = n.parent
  }
  const call = n.parent
  if (!call || !ts.isIdentifier(call.expression)) return -1
  return call.expression.text === 'tr' ? call.arguments.indexOf(n) : -1
}
// error and console text is for whoever reads the console, in English
const devText = (node) => {
  for (let n = node.parent; n && !ts.isSourceFile(n); n = n.parent) {
    if (ts.isNewExpression(n) && /Error$/.test(n.expression.getText()))
      return true
    if (ts.isCallExpression(n) && /^console\./.test(n.expression.getText()))
      return true
    if (ts.isBlock(n)) return false
  }
  return false
}

export function misplaced(name, text) {
  const src = ts.createSourceFile(name, text, ts.ScriptTarget.Latest, true)
  const found = []
  const kept = new Set()
  const where = (node, why) =>
    found.push(
      `${name}:${src.getLineAndCharacterOfPosition(node.getStart()).line + 1}: ${why}: ${JSON.stringify(node.text.slice(0, 70))}`,
    )
  const visit = (node) => {
    const literal =
      ts.isStringLiteral(node) ||
      ts.isNoSubstitutionTemplateLiteral(node) ||
      ts.isTemplateHead(node) ||
      ts.isTemplateMiddle(node) ||
      ts.isTemplateTail(node)
    if (literal) {
      const at = trArg(node)
      const t = node.text
      if (/ /.test(t) && SPANISH.test(t) && at !== 1 && name !== TABLE)
        where(
          node,
          at === 0
            ? "Spanish as tr()'s first, English, argument"
            : 'Spanish outside tr()',
        )
      else if (
        at === -1 &&
        name !== TABLE &&
        PROSE.test(t) &&
        !MARKUP.test(t) &&
        !devText(node) &&
        // a key ({ 'natural minor': … }) names the firmware's data, it is not shown
        !(ts.isPropertyAssignment(node.parent) && node.parent.name === node)
      ) {
        if (Object.hasOwn(KEPT, t)) kept.add(t)
        else where(node, 'English prose outside tr()')
      }
    }
    ts.forEachChild(node, visit)
  }
  visit(src)
  return { found, kept }
}

export const files = readdirSync(DIR).filter((f) => f.endsWith('.js'))
assert.ok(
  files.length > 20,
  `read only ${files.length} scripts in public/manual-doc`,
)
assert.ok(files.includes(TABLE), `public/manual-doc/${TABLE} is gone`)
const found = []
const kept = new Set()
for (const f of files) {
  const r = misplaced(f, readFileSync(new URL(f, DIR), 'utf8'))
  found.push(...r.found)
  for (const k of r.kept) kept.add(k)
}
assert.deepEqual(
  found,
  [],
  `text the other language would show untranslated:\n${found.join('\n')}`,
)
const stale = Object.keys(KEPT).filter((k) => !kept.has(k))
assert.deepEqual(stale, [], `KEPT lists literals no script has: ${stale}`)
console.log(
  `manual-tr: ${files.length} scripts, Spanish only as tr()'s second argument, no English prose outside tr() (${kept.size} kept as printed)`,
)
