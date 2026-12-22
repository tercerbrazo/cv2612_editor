// A bank as its own .json file: each position's name and sound, so it loads without the
// library it was saved from. One reader for every place that opens one.
import { BANK_CAPACITY } from './defaultBank.gen.ts'
import { checkName, cutName } from './names.ts'
import { withSsgOff } from './persist.ts'
import {
  checkInstrument,
  type SharedInstrument,
  toShared,
} from './shareLink.ts'

export const BANK_FILE_KIND = 'cv2612-bank'
export const BANK_FILE_VERSION = 2
// written while no position uses SSG-EG, so older editors still load the file
export const PRE_SSG_BANK_FILE_VERSION = 1
// a full bank is about 30 KB
export const BANK_FILE_MAX_BYTES = 256 * 1024

const FIELDS = ['kind', 'version', 'name', 'count', 'positions']

export type BankFile = { name: string; positions: SharedInstrument[] }

export const encodeBankFile = (
  name: string,
  positions: readonly { name: string; instrument: Instrument }[],
) => ({
  kind: BANK_FILE_KIND,
  version: positions.some((p) => p.instrument.operators.some((o) => o.ssg))
    ? BANK_FILE_VERSION
    : PRE_SSG_BANK_FILE_VERSION,
  name: cutName(name),
  count: positions.length,
  positions: positions.map((p) => {
    const s = toShared(p.name, p.instrument)
    return { name: s.name, ...s.instrument }
  }),
})

const isRecord = (v: unknown): v is Record<string, unknown> =>
  !!v && typeof v === 'object' && !Array.isArray(v)

const fail = (reason: string) => ({ ok: false as const, reason })

export function readBankFile(
  text: string,
): { ok: true; file: BankFile } | { ok: false; reason: string } {
  const bytes = new TextEncoder().encode(text).length
  if (bytes > BANK_FILE_MAX_BYTES)
    return fail(
      `${Math.ceil(bytes / 1024)} KB is too big for a bank file (at most ${BANK_FILE_MAX_BYTES / 1024} KB).`,
    )
  let v: unknown
  try {
    v = JSON.parse(text)
  } catch {
    return fail('Not a valid JSON file.')
  }
  if (!isRecord(v) || v.kind !== BANK_FILE_KIND)
    return fail('Not a CV2612 bank file.')
  if (
    v.version !== BANK_FILE_VERSION &&
    v.version !== PRE_SSG_BANK_FILE_VERSION
  )
    return fail(
      `Bank file version ${JSON.stringify(v.version)}; this editor reads ${PRE_SSG_BANK_FILE_VERSION} and ${BANK_FILE_VERSION}.`,
    )
  const extra = Object.keys(v).filter((k) => !FIELDS.includes(k))
  if (extra.length) return fail(`Unknown field ${extra.join(', ')}.`)
  let name: string
  try {
    name = checkName(v.name)
  } catch (e) {
    return fail(`Bank name: ${(e as Error).message}.`)
  }
  const { count } = v
  const positions =
    v.version === PRE_SSG_BANK_FILE_VERSION
      ? withSsgOff(v.positions)
      : v.positions
  if (
    !Number.isInteger(count) ||
    (count as number) < 0 ||
    (count as number) > BANK_CAPACITY
  )
    return fail(
      `count must be 0-${BANK_CAPACITY} (the module's bank), got ${JSON.stringify(count)}.`,
    )
  if (!Array.isArray(positions) || positions.length !== count)
    return fail(
      `count says ${count} positions, the file has ${Array.isArray(positions) ? positions.length : 'none'}.`,
    )
  const read: SharedInstrument[] = []
  for (const [i, p] of positions.entries())
    try {
      read.push(checkInstrument(p))
    } catch (e) {
      return fail(`Position ${i + 1}: ${(e as Error).message}.`)
    }
  return { ok: true, file: { name, positions: read } }
}

// the file's positions as the editor keeps a bank: `place` puts each sound in the library
// (reused or added) and gives its id; only slots off the shipped bank become overrides
export function placeBank(
  file: BankFile,
  shippedAt: (slot: number) => string,
  place: (name: string, instrument: Instrument) => string,
): { size: number; overrides: Record<number, string> } {
  const overrides: Record<number, string> = {}
  file.positions.forEach(({ name, instrument }, slot) => {
    const id = place(name, instrument)
    if (id !== shippedAt(slot)) overrides[slot] = id
  })
  return { size: file.positions.length, overrides }
}
