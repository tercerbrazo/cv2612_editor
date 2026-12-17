// Instrument share link: ?i=<version>.<base64url>. Pure and strict: a link either
// decodes to a complete, in-range instrument or throws; nothing half-loads.
// v1 = JSON (read only). v2 = the parameters bit-packed in LAYOUT_V2 order, the
// UTF-8 name, then a CRC-8 of everything before it.
import { ChannelParamEnum, OperatorParamEnum } from '../enums.ts'
import { crc32_push } from './checksum.ts'
import { getParamMeta, isParamValue } from './paramsHelpers.ts'
import { PATCH_FILE_KIND, type PatchFile } from './patchFile.ts'
import { CURRENT_VERSION } from './persist.ts'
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

// MSB-first bit stream over a byte array
function bitWriter(out: Uint8Array, start = 0) {
  let bit = start * 8
  return {
    put(v: number, width: number) {
      for (let i = width - 1; i >= 0; i--, bit++)
        if ((v >> i) & 1) out[bit >> 3] |= 0x80 >> (bit & 7)
    },
    bits: () => bit,
  }
}

function bitReader(bytes: Uint8Array, start = 0) {
  let bit = start * 8
  return {
    get(width: number) {
      if (bit + width > bytes.length * 8) throw new Error('too short')
      let v = 0
      for (let i = 0; i < width; i++, bit++)
        v = (v << 1) | ((bytes[bit >> 3] >> (7 - (bit & 7))) & 1)
      return v
    },
    bits: () => bit,
  }
}

const putInstrument = (
  put: (v: number, w: number) => void,
  inst: Instrument,
) => {
  for (const [k, w] of LAYOUT_V2.channel) put(inst[k], w)
  for (const op of inst.operators)
    for (const [k, w] of LAYOUT_V2.operator) put(op[k], w)
}

const getInstrument = (get: (w: number) => number) => {
  const obj: Record<string, unknown> = {}
  for (const [k, w] of LAYOUT_V2.channel) obj[k] = get(w)
  obj.operators = [0, 1, 2, 3].map(() =>
    Object.fromEntries(LAYOUT_V2.operator.map(([k, w]) => [k, get(w)])),
  )
  return obj
}

function packV2(name: string, inst: Instrument): Uint8Array {
  const nameBytes = new TextEncoder().encode(name)
  const out = new Uint8Array(V2_PARAM_BYTES + nameBytes.length + 1)
  putInstrument(bitWriter(out).put, inst)
  out.set(nameBytes, V2_PARAM_BYTES)
  out[out.length - 1] = crc8(out.subarray(0, out.length - 1))
  return out
}

const utf8 = (bytes: Uint8Array) =>
  new TextDecoder('utf-8', { fatal: true }).decode(bytes)

function unpackV2(bytes: Uint8Array): unknown {
  if (bytes.length < V2_PARAM_BYTES + 2) throw new Error('too short')
  if (crc8(bytes.subarray(0, bytes.length - 1)) !== bytes[bytes.length - 1])
    throw new Error('checksum mismatch')
  const { get } = bitReader(bytes)
  const obj = getInstrument(get)
  if (get(V2_PARAM_BYTES * 8 - V2_BITS) !== 0)
    throw new Error('padding bits set')
  obj.name = utf8(bytes.subarray(V2_PARAM_BYTES, bytes.length - 1))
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

export function checkName(raw: unknown): string {
  if (typeof raw !== 'string') throw new Error('name must be text')
  const name = raw.trim()
  if (!name || codePoints(name).length > NAME_MAX)
    throw new Error(`name must be 1-${NAME_MAX} characters`)
  return name
}

export function checkInstrument(raw: unknown): SharedInstrument {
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
  '1': (bytes) => JSON.parse(utf8(bytes)),
  '2': unpackV2,
}

const pick = (o: object, keys: readonly string[]) =>
  Object.fromEntries(keys.map((k) => [k, (o as Record<string, unknown>)[k]]))

export const cutName = (name: string) =>
  codePoints(name.trim()).slice(0, NAME_MAX).join('')

// a library entry carries more than the link (its origin, a cell's routing), and its name may be longer
export const toShared = (name: string, inst: Instrument): SharedInstrument =>
  checkInstrument({
    name: cutName(name),
    ...pick(inst, CHANNEL_KEYS),
    operators: inst.operators.map((op) => pick(op, OPERATOR_KEYS)),
  })

export function encodeInstrumentLink(name: string, inst: Instrument): string {
  const shared = toShared(name, inst)
  return `${VERSION}.${toB64url(packV2(shared.name, shared.instrument))}`
}

// a token is <version>.<base64url>; the reader for its version, or why there is none
function readToken<T>(
  token: string,
  readers: Record<string, (bytes: Uint8Array) => T>,
): T {
  const dot = token.indexOf('.')
  if (dot < 0) throw new Error('this link has no version')
  const read = readers[token.slice(0, dot)]
  if (!read)
    throw new Error(
      `this link is version ${token.slice(0, dot)}; this editor reads ${Object.keys(readers).join(', ')}`,
    )
  try {
    return read(fromB64url(token.slice(dot + 1)))
  } catch {
    throw new Error('this link is damaged (it does not decode)')
  }
}

export function decodeInstrumentLink(token: string): SharedInstrument {
  return checkInstrument(readToken(token, READERS))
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

// an entry named `name`, or the " (2)", " (3)"... placeInLibrary gave it on a clash
const sameName = (entry: string, name: string) => {
  const [e, n] = [cutName(entry), cutName(name)]
  return e === n || (e.startsWith(n) && /^ \(\d+\)$/.test(e.slice(n.length)))
}

// where a shared instrument lands: an entry with its name and sound is reused, else it is added
// under its name, " (2)", " (3)"... when taken; a link cuts names, so they compare cut
export function placeInLibrary(
  entries: { id: string; name: string; instrument: Instrument }[],
  name: string,
  inst: Instrument,
): { reuse: string } | { name: string } {
  const same = entries.find(
    (e) => sameName(e.name, name) && sameInstrument(e.instrument, inst),
  )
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

// Patch link: ?p=<version>.<base64url>, the Patch bar's 🔗. It carries what a patch file
// carries: name, scene LFOs, voice routing, the 24 cells and the name of each cell's origin.
// v1 = [sound count][origin count], then bit-packed: the distinct sounds (exact bits, LAYOUT_V2),
// 4 LFOs, 6 routings, each origin's sound, each cell's origin + edited flag (+ its own sound),
// zero padding; then length-prefixed UTF-8 names (patch, then origins); then a CRC-32.
// Scene link: ?s=<version>.<base64url>, the same v1 packing for one scene: no routing, no name.
export const PATCH_PARAM = 'p'
export const SCENE_PARAM = 's'
const PATCH_VERSION = '1'
const SCENE_VERSION = '1'
export const PATCH_LAYOUT_V1 = { lfo: 3, routing: 2 } as const
const SCENES = 4
const VOICES = 6
// every cell edited away from its own origin
export const PATCH_MAX_SOUNDS = 2 * SCENES * VOICES
export const SCENE_MAX_SOUNDS = 2 * VOICES
const CRC_BYTES = 4
// the id a link's origin carries until the library places it
export const linkOriginId = (i: number) => `link:${i}`

// what a link packs; the shape says which fields a kind of link has
type Shape = { scenes: number; routing: boolean; named: boolean }
const PATCH_SHAPE: Shape = { scenes: SCENES, routing: true, named: true }
const SCENE_SHAPE: Shape = { scenes: 1, routing: false, named: false }

type Cells = {
  name: string | null
  lfo: number[]
  routing: number[]
  sounds: Instrument[]
  origins: { name: string; sound: number }[]
  cells: { origin: number; sound: number | null }[]
}

const indexBits = (n: number) => (n > 1 ? Math.ceil(Math.log2(n)) : 0)

const soundBytes = (inst: Instrument) => {
  const out = new Uint8Array(V2_PARAM_BYTES)
  putInstrument(bitWriter(out).put, inst)
  return out
}

const crc32 = (bytes: Uint8Array) => crc32_push(0xffffffff, bytes)

function packCells(c: Cells): Uint8Array {
  const ws = indexBits(c.sounds.length)
  const wo = indexBits(c.origins.length)
  const bits =
    c.sounds.length * V2_BITS +
    c.lfo.length * PATCH_LAYOUT_V1.lfo +
    c.routing.length * PATCH_LAYOUT_V1.routing +
    c.origins.length * ws +
    c.cells.reduce((n, x) => n + wo + 1 + (x.sound === null ? 0 : ws), 0)
  const enc = new TextEncoder()
  const names = [
    ...(c.name === null ? [] : [c.name]),
    ...c.origins.map((o) => o.name),
  ].map((n) => enc.encode(n))
  const head = 2 + Math.ceil(bits / 8)
  const out = new Uint8Array(
    head + names.reduce((n, b) => n + 1 + b.length, 0) + CRC_BYTES,
  )
  out[0] = c.sounds.length
  out[1] = c.origins.length
  const { put } = bitWriter(out, 2)
  for (const s of c.sounds) putInstrument(put, s)
  for (const v of c.lfo) put(v, PATCH_LAYOUT_V1.lfo)
  for (const v of c.routing) put(v, PATCH_LAYOUT_V1.routing)
  for (const o of c.origins) put(o.sound, ws)
  for (const x of c.cells) {
    put(x.origin, wo)
    put(x.sound === null ? 0 : 1, 1)
    if (x.sound !== null) put(x.sound, ws)
  }
  let at = head
  for (const b of names) {
    out[at++] = b.length
    out.set(b, at)
    at += b.length
  }
  new DataView(out.buffer).setUint32(at, crc32(out.subarray(0, at)))
  return out
}

const copySound = (i: Instrument): Instrument => ({
  ...i,
  operators: i.operators.map((o) => ({ ...o })) as Instrument['operators'],
})

type Unpacked = {
  name: string
  lfo: number[]
  routing: number[]
  // one row of channels per scene, each pointing at its origin by linkOriginId
  scenes: Channel[][]
  sources: Record<string, { name: string; instrument: Instrument }>
}

function unpackCells(bytes: Uint8Array, shape: Shape): Unpacked {
  if (bytes.length < 2 + CRC_BYTES) throw new Error('too short')
  const end = bytes.length - CRC_BYTES
  const body = bytes.subarray(0, end)
  if (
    crc32(body) !== new DataView(bytes.buffer, bytes.byteOffset).getUint32(end)
  )
    throw new Error('checksum mismatch')
  const nCells = shape.scenes * VOICES
  const [nSounds, nOrigins] = body
  if (nSounds < 1 || nSounds > 2 * nCells)
    throw new Error('sound count out of range')
  if (nOrigins < 1 || nOrigins > nCells)
    throw new Error('origin count out of range')
  const ws = indexBits(nSounds)
  const wo = indexBits(nOrigins)
  const r = bitReader(body, 2)
  const index = (w: number, n: number) => {
    const i = r.get(w)
    if (i >= n) throw new Error('index out of range')
    return i
  }
  const sounds = Array.from(
    { length: nSounds },
    () => checkInstrument({ ...getInstrument(r.get), name: '-' }).instrument,
  )
  const lfo = Array.from({ length: shape.scenes }, () =>
    r.get(PATCH_LAYOUT_V1.lfo),
  )
  const routing = Array.from({ length: shape.routing ? VOICES : 0 }, () =>
    r.get(PATCH_LAYOUT_V1.routing),
  )
  const originSound = Array.from({ length: nOrigins }, () => index(ws, nSounds))
  const usedSounds = new Set(originSound)
  const usedOrigins = new Set<number>()
  const cells = Array.from({ length: nCells }, () => {
    const origin = index(wo, nOrigins)
    usedOrigins.add(origin)
    if (!r.get(1)) return { origin, sound: originSound[origin] }
    const sound = index(ws, nSounds)
    if (sound === originSound[origin])
      throw new Error('an edited cell repeats its origin')
    usedSounds.add(sound)
    return { origin, sound }
  })
  if (usedSounds.size !== nSounds || usedOrigins.size !== nOrigins)
    throw new Error('unused entries')
  const pad = (8 - (r.bits() % 8)) % 8
  if (r.get(pad) !== 0) throw new Error('padding bits set')
  let at = r.bits() / 8
  const names = Array.from({ length: (shape.named ? 1 : 0) + nOrigins }, () => {
    const len = body[at++]
    if (len === undefined || at + len > end) throw new Error('too short')
    const name = checkName(utf8(body.subarray(at, at + len)))
    at += len
    return name
  })
  if (at !== end) throw new Error('trailing bytes')
  const originNames = shape.named ? names.slice(1) : names
  return {
    name: shape.named ? names[0] : '',
    lfo,
    routing,
    scenes: lfo.map((_, sid) =>
      cells.slice(sid * VOICES, (sid + 1) * VOICES).map((c) => ({
        ...copySound(sounds[c.sound]),
        origin: linkOriginId(c.origin),
      })),
    ),
    sources: Object.fromEntries(
      originSound.map((s, i) => [
        linkOriginId(i),
        { name: originNames[i], instrument: copySound(sounds[s]) },
      ]),
    ),
  }
}

function unpackPatchV1(bytes: Uint8Array): PatchFile {
  const u = unpackCells(bytes, PATCH_SHAPE)
  return {
    kind: PATCH_FILE_KIND,
    version: CURRENT_VERSION,
    patch: {
      id: '',
      name: u.name,
      routing: u.routing as Patch['routing'],
      scenes: u.lfo.map((lfo, sid) => ({
        lfo,
        channels: u.scenes[sid],
      })) as Patch['scenes'],
    },
    sources: u.sources,
  }
}

// one scene off a link: its cells point at `sources` until the library places them
export type SharedScene = {
  scene: Scene
  sources: Record<string, { name: string; instrument: Instrument }>
}

function unpackSceneV1(bytes: Uint8Array): SharedScene {
  const u = unpackCells(bytes, SCENE_SHAPE)
  return {
    scene: { lfo: u.lfo[0], channels: u.scenes[0] as Scene['channels'] },
    sources: u.sources,
  }
}

const PATCH_READERS: Record<string, (bytes: Uint8Array) => PatchFile> = {
  '1': unpackPatchV1,
}
const SCENE_READERS: Record<string, (bytes: Uint8Array) => SharedScene> = {
  '1': unpackSceneV1,
}

// the sounds deduplicated by their exact bits (detune 7 and 3 sound alike but stay apart)
function collectCells(
  scenes: readonly Scene[],
  firstScene: number,
  library: Library,
): Pick<Cells, 'sounds' | 'origins' | 'cells' | 'lfo'> {
  const sounds: Instrument[] = []
  const soundAt = new Map<string, number>()
  const sound = (inst: Instrument) => {
    const key = soundBytes(inst).join()
    if (!soundAt.has(key)) {
      soundAt.set(key, sounds.length)
      sounds.push(inst)
    }
    return soundAt.get(key) as number
  }
  const origins: { name: string; sound: number }[] = []
  const originAt = new Map<string, number>()
  const cells = scenes.flatMap((scene, i) =>
    scene.channels.map((ch, cid) => {
      const entry = library[ch.origin]
      if (!entry)
        throw new Error(
          `scene ${'ABCD'[firstScene + i]} voice ${cid + 1}: its instrument is not in the library`,
        )
      if (!originAt.has(ch.origin)) {
        const shared = toShared(entry.name, entry.instrument)
        originAt.set(ch.origin, origins.length)
        origins.push({ name: shared.name, sound: sound(shared.instrument) })
      }
      const origin = originAt.get(ch.origin) as number
      const own = sound(toShared(entry.name, ch).instrument)
      return { origin, sound: own === origins[origin].sound ? null : own }
    }),
  )
  return { sounds, origins, cells, lfo: scenes.map((s) => s.lfo) }
}

export function encodePatchLink(patch: Patch, library: Library): string {
  const bytes = packCells({
    ...collectCells(patch.scenes, 0, library),
    name: checkName(cutName(patch.name)),
    routing: [...patch.routing],
  })
  return `${PATCH_VERSION}.${toB64url(bytes)}`
}

export function encodeSceneLink(
  patch: Patch,
  sid: SceneId,
  library: Library,
): string {
  const bytes = packCells({
    ...collectCells([patch.scenes[sid]], sid, library),
    name: null,
    routing: [],
  })
  return `${SCENE_VERSION}.${toB64url(bytes)}`
}

export const decodePatchLink = (token: string): PatchFile =>
  readToken(token, PATCH_READERS)

export const decodeSceneLink = (token: string): SharedScene =>
  readToken(token, SCENE_READERS)

// null when the URL carries no patch; throws when it carries a broken one
export function patchLinkFromUrl(url: string): PatchFile | null {
  const token = new URL(url).searchParams.get(PATCH_PARAM)
  return token === null ? null : decodePatchLink(token)
}

// null when the URL carries no scene; throws when it carries a broken one
export function sceneLinkFromUrl(url: string): SharedScene | null {
  const token = new URL(url).searchParams.get(SCENE_PARAM)
  return token === null ? null : decodeSceneLink(token)
}

const linkUrl = (base: string, param: string, token: string) => {
  const url = new URL(base)
  url.search = ''
  url.hash = ''
  url.searchParams.set(param, token)
  return url.toString()
}

export const patchLinkUrl = (base: string, patch: Patch, library: Library) =>
  linkUrl(base, PATCH_PARAM, encodePatchLink(patch, library))

export const sceneLinkUrl = (
  base: string,
  patch: Patch,
  sid: SceneId,
  library: Library,
) => linkUrl(base, SCENE_PARAM, encodeSceneLink(patch, sid, library))
