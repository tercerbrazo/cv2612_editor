// Instrument share link: ?i=<version>.<base64url>. Pure and strict: a link either
// decodes to a complete, in-range instrument or throws; nothing half-loads.
// v1 = JSON (read only). v2 = the parameters bit-packed in LAYOUT_V2 order, the
// UTF-8 name, then a CRC-8 of everything before it.
import { ChannelParamEnum, OperatorParamEnum } from '../enums.ts'
import { getParamMeta, isParamValue } from './paramsHelpers.ts'
import { sameInstrument } from './sameInstrument.ts'

export const SHARE_PARAM = 'i'
const VERSION = '2'
// in code points: a cut never splits a character, and encode and decode count alike
const NAME_MAX = 60
const codePoints = (s: string): string[] => [...s]

const CHANNEL_KEYS = Object.values(ChannelParamEnum) as ChannelParam[]
const OPERATOR_KEYS = Object.values(OperatorParamEnum) as OperatorParam[]

export type SharedInstrument = { name: string; instrument: Instrument }

// Frozen wire layout of v2: changing an entry breaks every link already shared.
// scripts/test-share-link.mjs checks it covers every parameter at its editor bit width.
export const LAYOUT_V2 = {
  channel: [
    ['al', 3],
    ['fb', 3],
    ['ams', 2],
    ['fms', 3],
  ],
  operator: [
    ['ar', 5],
    ['d1', 5],
    ['sl', 4],
    ['d2', 5],
    ['rr', 4],
    ['tl', 7],
    ['mul', 4],
    ['det', 3],
    ['rs', 2],
    ['am', 1],
  ],
} as const
const V2_BITS =
  LAYOUT_V2.channel.reduce((n, [, b]) => n + b, 0) +
  4 * LAYOUT_V2.operator.reduce((n, [, b]) => n + b, 0)
const V2_PARAM_BYTES = Math.ceil(V2_BITS / 8)

// CRC-8, polynomial 0x07: catches every single-bit error and every burst up to 8 bits
export function crc8(bytes: Uint8Array): number {
  let c = 0
  for (const b of bytes) {
    c ^= b
    for (let i = 0; i < 8; i++)
      c = c & 0x80 ? ((c << 1) ^ 0x07) & 0xff : (c << 1) & 0xff
  }
  return c
}

function packV2(name: string, inst: Instrument): Uint8Array {
  const nameBytes = new TextEncoder().encode(name)
  const out = new Uint8Array(V2_PARAM_BYTES + nameBytes.length + 1)
  let bit = 0
  const put = (v: number, width: number) => {
    for (let i = width - 1; i >= 0; i--, bit++)
      if ((v >> i) & 1) out[bit >> 3] |= 0x80 >> (bit & 7)
  }
  for (const [k, w] of LAYOUT_V2.channel) put(inst[k], w)
  for (const op of inst.operators)
    for (const [k, w] of LAYOUT_V2.operator) put(op[k], w)
  out.set(nameBytes, V2_PARAM_BYTES)
  out[out.length - 1] = crc8(out.subarray(0, out.length - 1))
  return out
}

function unpackV2(bytes: Uint8Array): unknown {
  if (bytes.length < V2_PARAM_BYTES + 2) throw new Error('too short')
  if (crc8(bytes.subarray(0, bytes.length - 1)) !== bytes[bytes.length - 1])
    throw new Error('checksum mismatch')
  let bit = 0
  const get = (width: number) => {
    let v = 0
    for (let i = 0; i < width; i++, bit++)
      v = (v << 1) | ((bytes[bit >> 3] >> (7 - (bit & 7))) & 1)
    return v
  }
  const obj: Record<string, unknown> = {}
  for (const [k, w] of LAYOUT_V2.channel) obj[k] = get(w)
  obj.operators = [0, 1, 2, 3].map(() =>
    Object.fromEntries(LAYOUT_V2.operator.map(([k, w]) => [k, get(w)])),
  )
  if (get(V2_PARAM_BYTES * 8 - V2_BITS) !== 0)
    throw new Error('padding bits set')
  obj.name = new TextDecoder('utf-8', { fatal: true }).decode(
    bytes.subarray(V2_PARAM_BYTES, bytes.length - 1),
  )
  return obj
}

function value(
  obj: Record<string, unknown>,
  key: string,
  where: string,
): number {
  const v = obj[key]
  if (!isParamValue(key as Param, v))
    throw new Error(
      `${where}${key} must be an integer 0-${getParamMeta(key as Param).max}, got ${JSON.stringify(v)}`,
    )
  return v
}

function onlyKeys(
  obj: Record<string, unknown>,
  allowed: string[],
  where: string,
) {
  const extra = Object.keys(obj).filter((k) => !allowed.includes(k))
  if (extra.length) throw new Error(`${where}unknown field ${extra.join(', ')}`)
}

function checkName(raw: unknown): string {
  if (typeof raw !== 'string') throw new Error('name must be text')
  const name = raw.trim()
  if (!name || codePoints(name).length > NAME_MAX)
    throw new Error(`name must be 1-${NAME_MAX} characters`)
  return name
}

function checkInstrument(raw: unknown): SharedInstrument {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw))
    throw new Error('not an instrument')
  const obj = raw as Record<string, unknown>
  onlyKeys(obj, ['name', 'operators', ...CHANNEL_KEYS], '')
  const ops = obj.operators
  if (!Array.isArray(ops) || ops.length !== 4)
    throw new Error('an instrument has exactly 4 operators')
  const instrument = Object.fromEntries(
    CHANNEL_KEYS.map((k) => [k, value(obj, k, '')]),
  ) as unknown as Instrument
  instrument.operators = ops.map((op, i) => {
    if (!op || typeof op !== 'object' || Array.isArray(op))
      throw new Error(`operator ${i + 1} is not an object`)
    const o = op as Record<string, unknown>
    onlyKeys(o, OPERATOR_KEYS, `operator ${i + 1}: `)
    return Object.fromEntries(
      OPERATOR_KEYS.map((k) => [k, value(o, k, `operator ${i + 1}: `)]),
    )
  }) as Instrument['operators']
  return { name: checkName(obj.name), instrument }
}

const toB64url = (bytes: Uint8Array): string => {
  let bin = ''
  for (const b of bytes) bin += String.fromCharCode(b)
  return btoa(bin).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '')
}

const fromB64url = (s: string): Uint8Array => {
  if (!/^[A-Za-z0-9_-]+$/.test(s)) throw new Error('not base64url')
  const bin = atob(s.replace(/-/g, '+').replace(/_/g, '/'))
  return Uint8Array.from(bin, (c) => c.charCodeAt(0))
}

const READERS: Record<string, (bytes: Uint8Array) => unknown> = {
  '1': (bytes) =>
    JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(bytes)),
  '2': unpackV2,
}

// a library entry carries more than the link (its origin), and its name may be longer
export function encodeInstrumentLink(name: string, inst: Instrument): string {
  const pick = (o: object, keys: readonly string[]) =>
    Object.fromEntries(keys.map((k) => [k, (o as Record<string, unknown>)[k]]))
  const shared = checkInstrument({
    name: codePoints(name.trim()).slice(0, NAME_MAX).join(''),
    ...pick(inst, CHANNEL_KEYS),
    operators: inst.operators.map((op) => pick(op, OPERATOR_KEYS)),
  })
  return `${VERSION}.${toB64url(packV2(shared.name, shared.instrument))}`
}

export function decodeInstrumentLink(token: string): SharedInstrument {
  const dot = token.indexOf('.')
  if (dot < 0) throw new Error('this link has no version')
  const read = READERS[token.slice(0, dot)]
  if (!read)
    throw new Error(
      `this link is version ${token.slice(0, dot)}; this editor reads ${Object.keys(READERS).join(', ')}`,
    )
  let raw: unknown
  try {
    raw = read(fromB64url(token.slice(dot + 1)))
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

// what someone pastes: the whole share URL, or just its token
export function parseInstrumentLink(text: string): SharedInstrument {
  const t = text.trim()
  if (!t) throw new Error('nothing pasted')
  if (/^https?:\/\//i.test(t)) {
    const shared = instrumentLinkFromUrl(t)
    if (!shared)
      throw new Error(`this URL carries no instrument (no ?${SHARE_PARAM}=)`)
    return shared
  }
  return decodeInstrumentLink(t)
}

// the first of `name`, `name (2)`, `name (3)`... that is not taken
export function freeName(taken: Iterable<string>, name: string): string {
  const used = new Set(taken)
  let unique = name
  for (let n = 2; used.has(unique); n++) unique = `${name} (${n})`
  return unique
}

// a copy of `name`: its numbered suffix is dropped first, so a copy of "Bass (2)" is "Bass (3)"
export const copyName = (taken: Iterable<string>, name: string): string =>
  freeName(taken, name.replace(/ \(\d+\)$/, ''))

// where a shared instrument lands: an identical entry is reused, a taken name gets " (2)", " (3)"...
export function placeInLibrary(
  entries: { id: string; name: string; instrument: Instrument }[],
  name: string,
  inst: Instrument,
): { reuse: string } | { name: string } {
  const same = entries.find((e) => sameInstrument(e.instrument, inst))
  if (same) return { reuse: same.id }
  return {
    name: freeName(
      entries.map((e) => e.name),
      name,
    ),
  }
}

export function instrumentLinkUrl(
  base: string,
  name: string,
  inst: Instrument,
): string {
  const url = new URL(base)
  url.search = ''
  url.hash = ''
  url.searchParams.set(SHARE_PARAM, encodeInstrumentLink(name, inst))
  return url.toString()
}
