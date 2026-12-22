// Loading a saved editor state (localStorage or a backup file) into this version of the editor.
// Pure: no DOM, so scripts/test-persist.mjs runs exactly this code.

import { NUM_VOICES } from '../monitor/frames.ts'
import { type Category, factoryCategory, toBrowserView } from './categories.ts'
import { BANK_CAPACITY, DEFAULT_BANK } from './defaultBank.gen.ts'
import { MOD_AXES, PATCHES_COUNT } from './fwProtocol.gen.ts'
import { freeName, nameOf } from './names.ts'
import {
  BINDING_INDEX_COUNT,
  clampParam,
  ENUM_SETTINGS,
  isOfferedSetting,
  isParamValue,
  isSettingParam,
  isSoundParam,
} from './paramsHelpers.ts'

export const INIT_INSTRUMENT_ID = 'sys_init'
export const SCENE_COUNT = PATCHES_COUNT

// a new patch, and the shape a saved one is checked against
export const blankPatch = (init: Instrument, id: string, name: string): Patch =>
  ({
    id,
    name,
    routing: Array(NUM_VOICES).fill(0b11),
    scenes: Array(SCENE_COUNT).fill({
      lfo: 0,
      channels: Array(NUM_VOICES).fill({ ...init, origin: INIT_INSTRUMENT_ID }),
    }),
  }) as Patch

// biome-ignore lint/suspicious/noExplicitAny: past versions' JSON; isRestorableState checks what the migrations produce
type Raw = Record<string, any>
type Migration = (s: Raw) => Raw

// the oldest saved version this editor can still read; older ones are kept for download, not loaded
export const OLDEST_READABLE = 15

// MIGRATIONS[i] turns a version OLDEST_READABLE + i state into the next version
export const MIGRATIONS: readonly Migration[] = [
  // 16: factory instruments get ids derived from their name, instead of new random ones per boot
  (s) => {
    const renamed = new Map<string, string>()
    for (const e of Object.values<Raw>(s.library ?? {}))
      if (e?.system) renamed.set(e.id, factoryId(e.name))
    return remapOrigins({ ...s, version: 16 }, (id) => renamed.get(id) ?? id)
  },
  // 17: the instrument bank written into the module: its size and the slots that differ from the shipped one
  (s) => ({
    ...s,
    bank: { size: DEFAULT_BANK.length, overrides: {} },
    version: 17,
  }),
  // 18: the bank remembers its name and the bank file it was loaded from
  (s) => ({
    ...s,
    bank: s.bank && { ...s.bank, name: '', file: '' },
    version: 18,
  }),
  // 19: SSG-EG per operator, off in every sound saved before it
  (s) => ({ ...withSsgOff(s), version: 19 }),
]

// the last version whose sounds carry no SSG-EG
export const PRE_SSG_VERSION = 18

// every operator list under v, its operators without an ssg given one at 0
export function withSsgOff<T>(v: T): T {
  if (Array.isArray(v)) return v.map(withSsgOff) as T
  if (!v || typeof v !== 'object') return v
  const out = Object.fromEntries(
    Object.entries(v).map(([k, x]) => [k, withSsgOff(x)]),
  ) as Raw
  if (Array.isArray(out.operators))
    out.operators = out.operators.map((op: unknown) =>
      op && typeof op === 'object' && !Array.isArray(op) && !('ssg' in op)
        ? { ...op, ssg: 0 }
        : op,
    )
  return out as T
}

// saves (and backups) older than this carry no bank
export const BANK_SINCE_VERSION = 17

// a version exists only through its migration, so bumping it without one cannot be written
export const CURRENT_VERSION = OLDEST_READABLE + MIGRATIONS.length

export const factoryId = (name: string): string =>
  'sys_' +
  name
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '_')
    .replace(/^_|_$/g, '')

// the module's shipped dial, as library ids; a name missing from the library is a build error, not a silent Init
export function defaultBankIds(library: Library): string[] {
  const ids = DEFAULT_BANK.map(factoryId)
  const missing = DEFAULT_BANK.filter((_, i) => !library[ids[i]])
  if (missing.length)
    throw new Error(
      `the firmware's default bank names instruments the editor lacks: ${missing.join(', ')}`,
    )
  return ids
}

// an entry of src/instruments.json: the sound, its name, and the library's category (metadata only)
export type FactoryEntry = Instrument & { name: string; category?: unknown }

export function factoryLibrary(bank: readonly FactoryEntry[]): Library {
  return Object.fromEntries(
    bank.map(({ name, category, ...instrument }) => {
      factoryCategory(name, category)
      const id = factoryId(name)
      return [
        id,
        {
          id,
          name,
          // src/instruments.json is the firmware's bank source: no SSG-EG there
          instrument: withSsgOff(instrument),
          system: true,
        } as LibraryEntry,
      ]
    }),
  )
}

// library id → category, for the factory entries that name one
export const factoryCategories = (
  bank: readonly FactoryEntry[],
): Record<string, Category> =>
  Object.fromEntries(
    bank.flatMap(({ name, category }) => {
      const c = factoryCategory(name, category)
      return c ? [[factoryId(name), c]] : []
    }),
  )

function remapOrigins(s: Raw, to: (id: string) => string): Raw {
  const patches = Object.fromEntries(
    Object.entries<Raw>(s.patches ?? {}).map(([pid, p]) => [
      pid,
      {
        ...p,
        scenes: p.scenes?.map((sc: Raw) => ({
          ...sc,
          channels: sc.channels?.map((ch: Raw) => ({
            ...ch,
            origin: to(ch.origin),
          })),
        })),
      },
    ]),
  )
  return { ...s, patches }
}

const isRecord = (v: unknown): v is Record<string, unknown> =>
  !!v && typeof v === 'object' && !Array.isArray(v)

// a patch's routing holds each voice's lr; every other sound parameter is stored under its own name
const paramAt = (key: string): Param | undefined =>
  key === 'routing' ? 'lr' : isSoundParam(key) ? key : undefined

// every field of ref, of the same type, arrays of ref's length; extra fields pass.
// A field named for a sound parameter also holds a value that parameter can take.
const sameShape = (v: unknown, ref: unknown, param?: Param): boolean => {
  if (Array.isArray(ref))
    return (
      Array.isArray(v) &&
      v.length === ref.length &&
      v.every((x, i) => sameShape(x, ref[i], param))
    )
  if (isRecord(ref))
    return (
      isRecord(v) &&
      Object.keys(ref).every((k) => sameShape(v[k], ref[k], paramAt(k)))
    )
  if (param) return isParamValue(param, v)
  return (
    typeof v === typeof ref && (typeof v !== 'number' || Number.isFinite(v))
  )
}

// one patch, and one library sound without its id: the parts a patch file carries
export const isPatchShape = (p: unknown, init: Instrument): boolean =>
  sameShape(p, blankPatch(init, '', ''))
export const isSourceShape = (s: unknown, init: Instrument): boolean =>
  sameShape(s, { name: '', instrument: init })

const inRange = (v: unknown, n: number) =>
  Number.isInteger(v) && (v as number) >= 0 && (v as number) < n

// what the app renders from a save, checked against the shapes the app itself creates
const isRestorableState = (
  s: unknown,
  init: Instrument,
  settingsRef: Settings,
): boolean => {
  if (!isRecord(s) || s.version !== CURRENT_VERSION) return false
  const { patches, pid, selection, settings, library, bindings, bank } = s
  const patchRef = blankPatch(init, '', '')
  const entryRef = { id: '', name: '', instrument: init }
  return (
    isRecord(patches) &&
    typeof pid === 'string' &&
    pid in patches &&
    Object.values(patches).every((p) => sameShape(p, patchRef)) &&
    Array.isArray(selection) &&
    selection.length > 0 &&
    selection.every(
      (r) =>
        isRecord(r) &&
        inRange(r.sid, SCENE_COUNT) &&
        inRange(r.cid, NUM_VOICES),
    ) &&
    isRecord(settings) &&
    Object.entries(settingsRef).every(
      ([k, ref]) => !(k in settings) || sameShape(settings[k], ref),
    ) &&
    isRecord(library) &&
    Object.values(library).every(
      (e) => (isRecord(e) && e.system === true) || sameShape(e, entryRef),
    ) &&
    Array.isArray(bindings) &&
    bindings.length === MOD_AXES &&
    bindings.every(
      (b) =>
        Array.isArray(b) && b.every((i) => inRange(i, BINDING_INDEX_COUNT)),
    ) &&
    isRecord(bank) &&
    typeof bank.size === 'number' &&
    Number.isInteger(bank.size) &&
    bank.size >= 0 &&
    bank.size <= BANK_CAPACITY &&
    isRecord(bank.overrides) &&
    typeof bank.name === 'string' &&
    typeof bank.file === 'string'
  )
}

type Restored =
  | {
      ok: true
      state: State
      dangling: number
      adjusted: string[]
      hasBank: boolean
      renamed: string[]
    }
  | { ok: false; reason: string }

// Migrates, validates, then takes the factory bank from this build and the user's own entries
// from the save. Channels whose origin no longer exists point to Init, keeping their sound.
export function restoreState(
  saved: unknown,
  factory: Library,
  defaults: { settings: Settings },
): Restored {
  if (!saved || typeof saved !== 'object' || Array.isArray(saved))
    return { ok: false, reason: 'not an editor state' }
  let s = saved as Raw
  const v = s.version
  if (typeof v !== 'number' || !Number.isInteger(v))
    return { ok: false, reason: 'no version' }
  if (v > CURRENT_VERSION)
    return {
      ok: false,
      reason: `saved by a newer editor (version ${v}; this one is ${CURRENT_VERSION})`,
    }
  if (v < OLDEST_READABLE)
    return {
      ok: false,
      reason: `version ${v} is older than this editor can read (${OLDEST_READABLE})`,
    }
  for (let at = v; at < CURRENT_VERSION; at++)
    s = MIGRATIONS[at - OLDEST_READABLE](s)
  const init = factory[INIT_INSTRUMENT_ID]?.instrument
  if (!init) throw new Error('the factory library has no Init')
  if (!isRestorableState(s, init, defaults.settings))
    return { ok: false, reason: 'incomplete or corrupt' }

  const mine = Object.fromEntries(
    Object.entries<Raw>(s.library).filter(([, e]) => e && !e.system),
  )
  const library = { ...factory, ...mine } as Library
  const renamed = [
    ...repairNames(Object.values(mine)),
    ...repairNames(Object.values<Raw>(s.patches)),
  ]
  let dangling = 0
  const fixed = remapOrigins(s, (id) => {
    if (id in library) return id
    dangling++
    return INIT_INSTRUMENT_ID
  })
  // a slot whose instrument is gone plays its shipped instrument again
  const overrides = Object.fromEntries(
    Object.entries<unknown>(s.bank.overrides).filter(([slot, id]) => {
      const keep =
        /^\d+$/.test(slot) &&
        Number(slot) < BANK_CAPACITY &&
        typeof id === 'string' &&
        id in library
      if (!keep) dangling++
      return keep
    }),
  )
  const bank = {
    size: s.bank.size,
    overrides,
    name: s.bank.name,
    file: s.bank.file,
  }
  const settings = clampSettings(
    { ...defaults.settings, ...s.settings },
    defaults.settings,
  )
  return {
    ok: true,
    dangling,
    hasBank: v >= BANK_SINCE_VERSION,
    renamed,
    adjusted: Object.entries(settings)
      .filter(([k, v]) => k in s.settings && s.settings[k] !== v)
      .map(([k, v]) => `${k} ${s.settings[k]}→${v}`),
    state: {
      ...fixed,
      ...toBrowserView(fixed.browserType, fixed.browserCategory),
      library,
      bank,
      settings,
    } as State,
  }
}

export const UNNAMED = 'Untitled'

// names saved before the name rule, made to obey it in place; returns each change as `"old"→"new"`
const repairNames = (entries: Raw[]): string[] => {
  const changed: string[] = []
  const taken = new Set(entries.map((e) => e.name as string))
  for (const e of entries) {
    if (nameOf(e.name) === e.name) continue
    taken.delete(e.name)
    const name = freeName(taken, nameOf(e.name) ?? UNNAMED)
    changed.push(`${JSON.stringify(e.name)}→${JSON.stringify(name)}`)
    e.name = name
    taken.add(name)
  }
  return changed
}

// a saved state or backup from before a limit existed holds what the module would: clamped, or the default
const clampSettings = (settings: Settings, defaults: Settings): Settings =>
  Object.fromEntries(
    Object.entries(settings).map(([k, v]) => {
      const id = k as SettingParam
      if (typeof v !== 'number' || !isSettingParam(id)) return [k, v]
      if (ENUM_SETTINGS.includes(id))
        return [k, isOfferedSetting(id, v) ? v : defaults[id]]
      return [k, clampParam(id, v)]
    }),
  ) as Settings

type Boot = {
  state: State
  unreadable: string | null
  reason?: string
  dangling?: number
  adjusted?: string[]
  renamed?: string[]
}

// What to boot from a localStorage save: it, or a fresh state plus the save kept aside to download.
export function bootFrom(
  raw: string | null,
  factory: Library,
  defaults: { settings: Settings },
  fresh: () => State,
): Boot {
  if (raw === null) return { state: fresh(), unreadable: null }
  let saved: unknown = null
  try {
    saved = JSON.parse(raw)
  } catch {
    return { state: fresh(), unreadable: raw, reason: 'not valid JSON' }
  }
  const r = restoreState(saved, factory, defaults)
  return r.ok
    ? {
        state: r.state,
        unreadable: null,
        dangling: r.dangling,
        adjusted: r.adjusted,
        renamed: r.renamed,
      }
    : { state: fresh(), unreadable: raw, reason: r.reason }
}

// a backup from before the bank keeps the bank in use, with the library entries it plays
export function withBankOf(
  restored: State,
  current: Pick<State, 'bank' | 'library'>,
): State {
  const library = { ...restored.library }
  for (const id of Object.values(current.bank.overrides))
    if (!(id in library) && current.library[id])
      library[id] = current.library[id]
  return {
    ...restored,
    library,
    bank: { ...current.bank, overrides: { ...current.bank.overrides } },
  }
}
