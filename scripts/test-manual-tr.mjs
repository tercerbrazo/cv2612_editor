// Every Spanish string the tutorial's scripts show goes through tr('es', 'en'): the English page
// runs the same scripts, so a bare Spanish literal would show up in it untranslated.
import assert from 'node:assert/strict'
import { readdirSync, readFileSync } from 'node:fs'
import ts from 'typescript'

const DIR = new URL('../public/manual-doc/', import.meta.url)
const SPANISH =
  /[áéíóúñ¿¡]|\b(de|la|el|que|los|las|con|por|para|sin|una|del|al|se|es|su|sus|cada|hasta|qué|más|nota|voz|voces|perilla|escena)\b/i

export function bareSpanish(name, text) {
  const src = ts.createSourceFile(name, text, ts.ScriptTarget.Latest, true)
  const found = []
  const inTr = (node) => {
    let n = node
    while (n.parent && !ts.isCallExpression(n.parent)) {
      if (ts.isSourceFile(n.parent) || ts.isBlock(n.parent)) return false
      n = n.parent
    }
    const call = n.parent
    return (
      !!call &&
      ts.isIdentifier(call.expression) &&
      call.expression.text === 'tr' &&
      call.arguments[0] === n
    )
  }
  const visit = (node) => {
    const literal =
      ts.isStringLiteral(node) ||
      ts.isNoSubstitutionTemplateLiteral(node) ||
      ts.isTemplateHead(node) ||
      ts.isTemplateMiddle(node) ||
      ts.isTemplateTail(node)
    if (
      literal &&
      / /.test(node.text) &&
      SPANISH.test(node.text) &&
      !inTr(node)
    )
      found.push(
        `${name}:${src.getLineAndCharacterOfPosition(node.getStart()).line + 1}: ${JSON.stringify(node.text.slice(0, 70))}`,
      )
    ts.forEachChild(node, visit)
  }
  visit(src)
  return found
}

export const files = readdirSync(DIR).filter((f) => f.endsWith('.js'))
assert.ok(
  files.length > 20,
  `read only ${files.length} scripts in public/manual-doc`,
)
const bare = files.flatMap((f) =>
  bareSpanish(f, readFileSync(new URL(f, DIR), 'utf8')),
)
assert.deepEqual(
  bare,
  [],
  `Spanish text outside tr() in the tutorial's scripts (the English page would show it):\n${bare.join('\n')}`,
)
console.log(
  `manual-tr: ${files.length} scripts, every Spanish literal inside tr()`,
)
