// The instrument bank inside a firmware image (fw factory_bank_t): found by its header, rewritten
// in place, so a user's bank travels in the same image the MIDI update already sends.
import { BANK_HEADER_LEN, BANK_MAGIC, BOOT_START } from '../utils/bootProtocol.gen.ts'
import { CHANNEL_T_LEN, encodeChannel } from '../utils/channelBytes.ts'
import type { Image } from './firmwareCatalog.ts'

export const BANK_LR = 3 // both outputs, as json_to_progmem.py bakes the factory bank

const MAGIC = [0, 8, 16, 24].map((s) => (BANK_MAGIC >>> s) & 0xff)

export type BankAt = { data: number; count: number }

// the image cannot carry the bank (as opposed to failing to load)
export class BankError extends Error {}

export function findBank(mem: Uint8Array): BankAt {
  const hits: number[] = []
  for (let i = 0; i + BANK_HEADER_LEN <= BOOT_START; i++)
    if (MAGIC.every((b, k) => mem[i + k] === b)) hits.push(i)
  if (hits.length === 0) throw new BankError('this firmware has no editable bank (it predates the bank header)')
  if (hits.length > 1) throw new BankError(`the bank header appears ${hits.length} times in this firmware: refusing to guess`)
  const count = mem[hits[0] + 4]
  const size = mem[hits[0] + 5]
  if (size !== CHANNEL_T_LEN) throw new BankError(`this firmware's bank holds ${size}-byte instruments, the editor writes ${CHANNEL_T_LEN}`)
  const data = hits[0] + BANK_HEADER_LEN
  if (data + count * size > BOOT_START) throw new BankError('the bank header points past the app area')
  return { data, count }
}

export function readBank(mem: Uint8Array): Uint8Array[] {
  const { data, count } = findBank(mem)
  return Array.from({ length: count }, (_, i) => mem.slice(data + i * CHANNEL_T_LEN, data + (i + 1) * CHANNEL_T_LEN))
}

export function withBank(img: Image, bank: readonly Instrument[]): Image {
  const { data, count } = findBank(img.mem)
  if (bank.length !== count) throw new BankError(`this firmware has ${count} bank slots, the editor's bank has ${bank.length}`)
  const mem = img.mem.slice()
  bank.forEach((inst, i) => mem.set(encodeChannel(inst, BANK_LR), data + i * CHANNEL_T_LEN))
  return { ...img, mem }
}

// slot -> library id for the slots that differ from the factory bank
export type BankOverrides = Record<number, string>

export function bankInstruments(overrides: BankOverrides, factoryIds: readonly string[], library: Library): Instrument[] {
  return factoryIds.map((id, slot) => library[overrides[slot]]?.instrument ?? library[id].instrument)
}

// what the flasher sends: the image untouched while the bank is the factory one
export function withUserBank(img: Image, overrides: BankOverrides, factoryIds: readonly string[], library: Library): Image {
  if (Object.keys(overrides).length === 0) return img
  return withBank(img, bankInstruments(overrides, factoryIds, library))
}
