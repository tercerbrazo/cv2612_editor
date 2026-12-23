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
  /^\s*(?:<span class="pin">[^<]*<\/span>)?\s*(?:<span>)?\s*<b>[^<]*<\/b>\s*:/
const BLOCK = /<(p|figcaption|li)\b[^>]*>/g
const PART_END = /<h[1-3]\b|<\/section>/g

// a heading or a section gives the text blocks after it, up to the next heading; any other element, its own text
// a block that ends in a colon announces the next one, so both are read
export function manualExcerpt(html: string, anchor: string): string | null {
  const at = html.search(new RegExp(`<[a-z0-9]+\\b[^>]*\\sid="${anchor}"`))
  if (at < 0) return null
  const tag = /^<([a-z0-9]+)/i.exec(html.slice(at))?.[1].toLowerCase() ?? ''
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
