// What this browser last flashed into a module: the editor cannot read the module back.
// Pure parsing and comparison; the valtio store lives in onModuleStore.ts.
import { BankError, readBank } from './bank.ts'

export type OnModule = {
  v: 1
  at: string // ISO time of the flash
  firmware: string
  route: 'icsp' | 'midi'
  // null: that firmware has no editable bank
  bank: readonly { readonly name: string; readonly bytes: string }[] | null
}

export const toHex = (b: ArrayLike<number>) =>
  Array.from(b, (x) => x.toString(16).padStart(2, '0')).join('')

// the bank as the image really carries it, named by the positions the editor put there
export function recordFlash(
  mem: Uint8Array,
  names: readonly string[],
  firmware: string,
  route: OnModule['route'],
  at: Date,
): OnModule {
  let bank: OnModule['bank'] = null
  try {
    bank = readBank(mem).map((b, i) => ({
      name: names[i] ?? `position ${i + 1}`,
      bytes: toHex(b),
    }))
  } catch (e) {
    if (!(e instanceof BankError)) throw e
  }
  return { v: 1, at: at.toISOString(), firmware, route, bank }
}

export type Parsed =
  | { record: OnModule | null; problem: null }
  | { record: null; problem: string }

// null raw = never flashed from here; anything unreadable is a problem, not "never flashed"
export function parseOnModule(raw: string | null): Parsed {
  if (raw === null) return { record: null, problem: null }
  let r: Record<string, unknown> | null
  try {
    r = JSON.parse(raw)
  } catch {
    return { record: null, problem: 'the saved record is not valid JSON' }
  }
  const okBank =
    r?.bank === null ||
    (Array.isArray(r?.bank) &&
      r.bank.every(
        (e: { name?: unknown; bytes?: unknown } | null) =>
          typeof e?.name === 'string' &&
          typeof e?.bytes === 'string' &&
          /^[0-9a-f]*$/.test(e.bytes),
      ))
  if (
    r?.v !== 1 ||
    typeof r.at !== 'string' ||
    Number.isNaN(Date.parse(r.at)) ||
    typeof r.firmware !== 'string' ||
    (r.route !== 'icsp' && r.route !== 'midi') ||
    !okBank
  )
    return {
      record: null,
      problem: 'the saved record is incomplete or corrupt',
    }
  return { record: r as unknown as OnModule, problem: null }
}

// positions whose instrument differs from what the module holds, counting a size change
export function pendingSlots(
  current: readonly string[],
  onModule: OnModule,
): number[] {
  const sent = onModule.bank ?? []
  const n = Math.max(current.length, sent.length)
  return Array.from({ length: n }, (_, i) => i).filter(
    (i) => current[i] !== sent[i]?.bytes,
  )
}
