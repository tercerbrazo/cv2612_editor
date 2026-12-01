// Instrument share link: ?i=1.<base64url(JSON)>. Pure and strict: a link either
// decodes to a complete, in-range instrument or throws; nothing half-loads.
import { ChannelParamEnum, OperatorParamEnum } from '../enums.ts'
import { getParamMeta } from './paramsHelpers.ts'
import { sameInstrument } from './hashing.ts'

export const SHARE_PARAM = 'i'
const VERSION = '1'
export const NAME_MAX = 60

const CHANNEL_KEYS = Object.values(ChannelParamEnum) as ChannelParam[]
const OPERATOR_KEYS = Object.values(OperatorParamEnum) as OperatorParam[]

export type SharedInstrument = { name: string; instrument: Instrument }

function value(obj: Record<string, unknown>, key: string, where: string): number {
  const v = obj[key]
  const max = getParamMeta(key as Param).max
  if (typeof v !== 'number' || !Number.isInteger(v) || v < 0 || v > max)
    throw new Error(`${where}${key} must be an integer 0-${max}, got ${JSON.stringify(v)}`)
  return v
}

function onlyKeys(obj: Record<string, unknown>, allowed: string[], where: string) {
  const extra = Object.keys(obj).filter((k) => !allowed.includes(k))
  if (extra.length) throw new Error(`${where}unknown field ${extra.join(', ')}`)
}

function checkName(raw: unknown): string {
  if (typeof raw !== 'string') throw new Error('name must be text')
  const name = raw.trim()
  if (!name || name.length > NAME_MAX) throw new Error(`name must be 1-${NAME_MAX} characters`)
  return name
}

function checkInstrument(raw: unknown): SharedInstrument {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) throw new Error('not an instrument')
  const obj = raw as Record<string, unknown>
  onlyKeys(obj, ['name', 'operators', ...CHANNEL_KEYS], '')
  const ops = obj.operators
  if (!Array.isArray(ops) || ops.length !== 4) throw new Error('an instrument has exactly 4 operators')
  const instrument = Object.fromEntries(CHANNEL_KEYS.map((k) => [k, value(obj, k, '')])) as unknown as Instrument
  instrument.operators = ops.map((op, i) => {
    if (!op || typeof op !== 'object' || Array.isArray(op)) throw new Error(`operator ${i + 1} is not an object`)
    const o = op as Record<string, unknown>
    onlyKeys(o, OPERATOR_KEYS, `operator ${i + 1}: `)
    return Object.fromEntries(OPERATOR_KEYS.map((k) => [k, value(o, k, `operator ${i + 1}: `)]))
  }) as Instrument['operators']
  return { name: checkName(obj.name), instrument }
}

const toB64url = (s: string): string => {
  let bin = ''
  for (const b of new TextEncoder().encode(s)) bin += String.fromCharCode(b)
  return btoa(bin).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '')
}

const fromB64url = (s: string): string => {
  if (!/^[A-Za-z0-9_-]+$/.test(s)) throw new Error('not base64url')
  const bin = atob(s.replace(/-/g, '+').replace(/_/g, '/'))
  return new TextDecoder('utf-8', { fatal: true }).decode(Uint8Array.from(bin, (c) => c.charCodeAt(0)))
}

export function encodeInstrumentLink(name: string, inst: Instrument): string {
  const shared = checkInstrument({ name, ...inst })
  return `${VERSION}.${toB64url(JSON.stringify({ name: shared.name, ...shared.instrument }))}`
}

export function decodeInstrumentLink(token: string): SharedInstrument {
  const dot = token.indexOf('.')
  if (dot < 0) throw new Error('this link has no version')
  if (token.slice(0, dot) !== VERSION)
    throw new Error(`this link is version ${token.slice(0, dot)}; this editor reads version ${VERSION}`)
  let raw: unknown
  try {
    raw = JSON.parse(fromB64url(token.slice(dot + 1)))
  } catch {
    throw new Error('this link is damaged (it does not decode)')
  }
  return checkInstrument(raw)
}

// null when the URL carries no instrument; throws when it carries a broken one
export function instrumentLinkFromUrl(url: string): SharedInstrument | null {
  const token = new URL(url).searchParams.get(SHARE_PARAM)
  return token === null ? null : decodeInstrumentLink(token)
}

// where a shared instrument lands: an identical entry is reused, a taken name gets " (2)", " (3)"...
export function placeInLibrary(
  entries: { id: string; name: string; instrument: Instrument }[],
  name: string,
  inst: Instrument,
): { reuse: string } | { name: string } {
  const same = entries.find((e) => sameInstrument(e.instrument, inst))
  if (same) return { reuse: same.id }
  const taken = new Set(entries.map((e) => e.name))
  let unique = name
  for (let n = 2; taken.has(unique); n++) unique = `${name} (${n})`
  return { name: unique }
}

export function instrumentLinkUrl(base: string, name: string, inst: Instrument): string {
  const url = new URL(base)
  url.search = ''
  url.hash = ''
  url.searchParams.set(SHARE_PARAM, encodeInstrumentLink(name, inst))
  return url.toString()
}
