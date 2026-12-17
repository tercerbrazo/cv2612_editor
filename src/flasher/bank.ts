// The instrument bank inside a firmware image (fw factory_bank_t): found by its header, rewritten
// in place, so a user's bank travels in the same image the MIDI update already sends.
import {
  BANK_HEADER_LEN,
  BANK_MAGIC,
  BOOT_START,
} from '../utils/bootProtocol.gen.ts'
import { CHANNEL_T_LEN, encodeChannel } from '../utils/channelBytes.ts'
import type { Image } from './firmwareCatalog.ts'

export const BANK_LR = 3 // both outputs, as json_to_progmem.py bakes the factory bank

const MAGIC = [0, 8, 16, 24].map((s) => (BANK_MAGIC >>> s) & 0xff)

export type BankAt = { data: number; count: number; capacity: number }

// the image cannot carry the bank (as opposed to failing to load)
export class BankError extends Error {}

// header: magic (4), count, capacity, channel size
export function findBank(mem: Uint8Array): BankAt {
  const hits: number[] = []
  for (let i = 0; i + BANK_HEADER_LEN <= BOOT_START; i++)
    if (MAGIC.every((b, k) => mem[i + k] === b)) hits.push(i)
  if (hits.length === 0)
    throw new BankError(
      'this firmware has no editable bank (it predates the bank header)',
    )
  if (hits.length > 1)
    throw new BankError(
      `the bank header appears ${hits.length} times in this firmware: refusing to guess`,
    )
  const [count, capacity, size] = [4, 5, 6].map((k) => mem[hits[0] + k])
  if (size !== CHANNEL_T_LEN)
    throw new BankError(
      `this firmware's bank holds ${size}-byte instruments, the editor writes ${CHANNEL_T_LEN}`,
    )
  if (count > capacity)
    throw new BankError(
      `the bank header says ${count} instruments in room for ${capacity}`,
    )
  const data = hits[0] + BANK_HEADER_LEN
  if (data + capacity * size > BOOT_START)
    throw new BankError('the bank header points past the app area')
  return { data, count, capacity }
}

export function readBank(mem: Uint8Array): Uint8Array[] {
  const { data, count } = findBank(mem)
  return Array.from({ length: count }, (_, i) =>
    mem.slice(data + i * CHANNEL_T_LEN, data + (i + 1) * CHANNEL_T_LEN),
  )
}

// the bytes each position gets in the image
export const bankBytes = (bank: readonly Instrument[]) =>
  bank.map((inst) => encodeChannel(inst, BANK_LR))

// the bank in, its count in the header, the unused room zeroed
export function withBank(img: Image, bank: readonly Instrument[]): Image {
  const { data, capacity } = findBank(img.mem)
  if (bank.length > capacity)
    throw new BankError(
      `this firmware holds up to ${capacity} instruments, your bank has ${bank.length}`,
    )
  const mem = img.mem.slice()
  mem[data - BANK_HEADER_LEN + 4] = bank.length
  mem.fill(0, data, data + capacity * CHANNEL_T_LEN)
  bankBytes(bank).forEach((b, i) => {
    mem.set(b, data + i * CHANNEL_T_LEN)
  })
  return { ...img, mem }
}

// slot -> library id where the user's bank differs from the shipped one; kept past `size`
// so shrinking and growing the bank back brings the choices back
export type BankOverrides = Record<number, string>
export type UserBank = { overrides: BankOverrides; size: number; file?: string }

// the shipped instrument at a slot; past the shipped bank, Init
export const defaultAt = (
  defaultIds: readonly string[],
  slot: number,
  initId: string,
) => defaultIds[slot] ?? initId

export function bankIds(
  bank: UserBank,
  defaultIds: readonly string[],
  library: Library,
  initId: string,
): string[] {
  return Array.from({ length: bank.size }, (_, slot) => {
    const own = bank.overrides[slot]
    return own !== undefined && library[own]
      ? own
      : defaultAt(defaultIds, slot, initId)
  })
}

export const changedSlots = (bank: UserBank) =>
  Object.keys(bank.overrides).filter((s) => Number(s) < bank.size).length

export const isShippedBank = (bank: UserBank, defaultIds: readonly string[]) =>
  bank.size === defaultIds.length && changedSlots(bank) === 0

// what the flasher sends: the image untouched while the bank is the shipped one
export function withUserBank(
  img: Image,
  bank: UserBank,
  defaultIds: readonly string[],
  library: Library,
  initId: string,
): Image {
  if (isShippedBank(bank, defaultIds)) return img
  return withBank(img, userBankInstruments(bank, defaultIds, library, initId))
}

// each position's library entry: its name and sound
export const userBankEntries = (
  bank: UserBank,
  defaultIds: readonly string[],
  library: Library,
  initId: string,
) => bankIds(bank, defaultIds, library, initId).map((id) => library[id])

export const userBankInstruments = (
  bank: UserBank,
  defaultIds: readonly string[],
  library: Library,
  initId: string,
) => userBankEntries(bank, defaultIds, library, initId).map((e) => e.instrument)

// one line for the panel and the flasher: what goes into the module
export function bankSummary(
  bank: UserBank,
  defaultIds: readonly string[],
): string {
  if (isShippedBank(bank, defaultIds))
    return ['factory bank', bank.file].filter(Boolean).join(' · ')
  return [
    'your bank',
    bank.file,
    `${bank.size} position${bank.size === 1 ? '' : 's'}`,
    `${changedSlots(bank)} changed from factory`,
  ]
    .filter(Boolean)
    .join(' · ')
}
