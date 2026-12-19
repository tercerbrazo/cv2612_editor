// The one rule for a name the user sees (library entry, patch, link): no control or bidi-control
// characters, trimmed, 1-60 characters. Links carry it, so the library keeps to it too.
export const NAME_MAX = 60 // in code points: a cut never splits a character

// C0/C1 controls and DEL read as a space; bidi controls are dropped, so nothing reorders the text
const CONTROLS = /\p{Cc}+/gu
const BIDI_CONTROLS = /[؜‎‏‪-‮⁦-⁩]/g

const clean = (raw: string): string =>
  raw.replace(BIDI_CONTROLS, '').replace(CONTROLS, ' ').trim()

// what a link carries and what the library stores: cleaned, cut to NAME_MAX, trimmed again
export const cutName = (raw: string): string =>
  [...clean(raw)].slice(0, NAME_MAX).join('').trim()

declare const named: unique symbol
// a name that passed nameOf: the only way to name a library entry or a patch
export type Name = string & { readonly [named]: true }

// null when nothing is left of it
export const nameOf = (raw: string): Name | null => {
  const name = cutName(raw)
  return name ? (name as Name) : null
}

export const NAME_RULE = `name must be 1-${NAME_MAX} characters`

export const toName = (raw: string): Name => {
  const name = nameOf(raw)
  if (name === null) throw new Error(NAME_RULE)
  return name
}

// `name (n)`, its base shortened so the whole stays within NAME_MAX
export const numberedName = (name: string, n: number): Name => {
  const suffix = ` (${n})`
  const base = [...cutName(name)].slice(0, NAME_MAX - suffix.length).join('')
  return toName(`${base.trimEnd()}${suffix}`)
}

// a name read off a link: what the encoder writes, exactly, or refused
export const checkName = (raw: unknown): Name => {
  if (typeof raw !== 'string') throw new Error('name must be text')
  const name = toName(raw)
  if (name !== clean(raw)) throw new Error(NAME_RULE)
  return name
}

// the first of `name`, `name (2)`, `name (3)`... that is not taken
export function freeName(taken: Iterable<string>, name: string): Name {
  const used = new Set(taken)
  let unique = toName(name)
  for (let n = 2; used.has(unique); n++) unique = numberedName(name, n)
  return unique
}

// every name typed or carried for a library entry or patch: one another entry has gets " (2)"...
export const nameAmong = (
  entries: Record<string, { name: string }>,
  raw: string,
  self?: string,
): Name =>
  freeName(
    Object.entries(entries).flatMap(([id, e]) => (id === self ? [] : [e.name])),
    raw,
  )

// a copy of `name`: its numbered suffix is dropped first, so a copy of "Bass (2)" is "Bass (3)"
export const copyName = (taken: Iterable<string>, name: string): Name =>
  freeName(taken, name.replace(/ \(\d+\)$/, ''))
