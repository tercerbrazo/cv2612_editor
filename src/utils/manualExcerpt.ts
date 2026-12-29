// The opening lines of a tutorial part, read from the tutorial page itself: the text has one copy.
export const EXCERPT_MAX = 220

const HEADING = /^h[1-6]$/
const ENTITY: Record<string, string> = {
  amp: '&',
  lt: '<',
  gt: '>',
  quot: '"',
  nbsp: ' ',
}

// the element's inner HTML, matching nested tags of its own name
function inner(html: string, start: number, tag: string): string {
  const open = html.indexOf('>', start) + 1
  const re = new RegExp(`<(/?)${tag}\\b[^>]*>`, 'gi')
  re.lastIndex = open
  let depth = 1
  for (let m = re.exec(html); m; m = re.exec(html)) {
    depth += m[1] ? -1 : 1
    if (!depth) return html.slice(open, m.index)
  }
  return html.slice(open)
}

const text = (fragment: string) =>
  fragment
    // nested lists and labs are details, not the opening lines
    .replace(/<(ul|ol|figure|div|svg|table)\b[\s\S]*?<\/\1>/gi, ' ')
    .replace(/<span class="pin">[^<]*<\/span>/g, ' ')
    .replace(/<[^>]+>/g, ' ')
    .replace(/&(#\d+|[a-z]+);/gi, (e, k: string) =>
      k[0] === '#' ? String.fromCodePoint(+k.slice(1)) : (ENTITY[k] ?? e),
    )
    .replace(/\s+/g, ' ')
    .replace(/\s+([.,;:)])/g, '$1')
    .replace(/\(\s+/g, '(')
    .trim()

// whole sentences up to EXCERPT_MAX; one longer sentence is cut at a word, with an ellipsis
export function clip(s: string): string {
  const sentences = s.match(/[^.!?]+(?:[.!?]+(?=\s|$)|$)/g) ?? [s]
  let out = ''
  for (const raw of sentences) {
    const next = (out + raw).trim()
    if (next.length > EXCERPT_MAX) break
    out = next
  }
  if (out) return out
  const cut = s.slice(0, EXCERPT_MAX - 1)
  return `${cut.slice(0, cut.lastIndexOf(' '))}…`
}

// a legend item opens with its number and a bold label, which the help card's title already says
const LABEL =
  /^\s*(?:<span class="pin">[^<]*<\/span>)?\s*(?:<span>)?\s*<b>([^<]*?):?<\/b>\s*:?/
const BLOCK = /<(p|figcaption|li)\b[^>]*>/g
const PART_END = /<h[1-3]\b|<\/section>/g

// a heading or a section gives the text blocks after it, up to the next heading; any other element, its own text
// a block that ends in a colon announces the next one, so both are read
const find = (html: string, anchor: string) => {
  const at = html.search(new RegExp(`<[a-z0-9]+\\b[^>]*\\sid="${anchor}"`))
  const tag = /^<([a-z0-9]+)/i.exec(html.slice(at))?.[1].toLowerCase() ?? ''
  return { at, tag }
}

export function manualExcerpt(html: string, anchor: string): string | null {
  const { at, tag } = find(html, anchor)
  if (at < 0) return null
  if (!HEADING.test(tag) && tag !== 'section') {
    const rest = inner(html, at, tag).replace(LABEL, '')
    const own = text(rest)
    if (!own) return null
    // a sentence left without its label starts in capitals, unless it opens with a code name
    const code = /^\s*<span class="mono">/.test(rest)
    return clip(code ? own : own[0].toUpperCase() + own.slice(1))
  }
  PART_END.lastIndex = html.indexOf('>', at)
  if (tag === 'section') PART_END.lastIndex = html.indexOf('</h2>', at)
  const end = PART_END.exec(html)?.index ?? html.length
  BLOCK.lastIndex = html.indexOf(
    '>',
    tag === 'section' ? html.indexOf('</h2>', at) : at,
  )
  let read = ''
  for (let m = BLOCK.exec(html); m && m.index < end; m = BLOCK.exec(html)) {
    const block = text(inner(html, m.index, m[1]))
    if (!block) continue
    read = `${read} ${block}`.trim()
    if (!read.endsWith(':')) break
    BLOCK.lastIndex = m.index + m[0].length + inner(html, m.index, m[1]).length
  }
  return read ? clip(read) : null
}

// the part's own name: its heading, a section's h2, a legend item's bold label, else the heading above it
export function manualHeading(html: string, anchor: string): string | null {
  const { at, tag } = find(html, anchor)
  if (at < 0) return null
  if (HEADING.test(tag)) return text(inner(html, at, tag)) || null
  if (tag === 'section') {
    const h = html.indexOf('<h2', at)
    return h < 0 ? null : text(inner(html, h, 'h2')) || null
  }
  const label = LABEL.exec(inner(html, at, tag))?.[1]
  if (label) return text(label) || null
  const above = [...html.slice(0, at).matchAll(/<(h[2-4])\b/g)].at(-1)
  return above ? text(inner(html, above.index, above[1])) || null : null
}

// the card's own words, in the language of the tutorial page it reads
export const CARD_TEXT = {
  es: {
    help: 'Ayuda',
    open: 'Abrir en el manual',
    close: 'Cerrar',
    unreadable: 'No se pudo leer el tutorial.',
  },
  en: {
    help: 'Help',
    open: 'Open in manual',
    close: 'Close',
    unreadable: 'The tutorial could not be read.',
  },
} as const
export type CardLang = keyof typeof CARD_TEXT
// the editor's own language: a page that cannot be read, or one in a language the table lacks
export const CARD_FALLBACK: CardLang = 'en'

export function manualLang(html: string): CardLang {
  const lang = /<html\b[^>]*\slang="([a-z]+)/i.exec(html)?.[1].toLowerCase()
  return lang && lang in CARD_TEXT ? (lang as CardLang) : CARD_FALLBACK
}
