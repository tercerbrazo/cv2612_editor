// A user's bank from instrument to wire: withUserBank's image, read back; the SysEx the MIDI
// update sends and the pages the ISP flasher programs, each decoded here on its own, carry it.
import assert from 'node:assert/strict'
import { BANK_LR, readBank, withUserBank } from '../src/flasher/bank.ts'
import {
  appOnly,
  bootloaderFromHex,
  withBootloader,
} from '../src/flasher/firmwareCatalog.ts'
import {
  BANK_HEADER_LEN,
  BANK_MAGIC,
  BOOT_START,
} from '../src/utils/bootProtocol.gen.ts'
import { CHANNEL_T_LEN, encodeChannel } from '../src/utils/channelBytes.ts'
import { BANK_CAPACITY } from '../src/utils/defaultBank.gen.ts'
import { flashFirmware } from '../src/utils/ispFlasher.ts'
import { memToFrames } from '../src/utils/midiFlasher.ts'
import { INIT_INSTRUMENT_ID } from '../src/utils/persist.ts'
import {
  BANK_CASES,
  baseImage,
  bootImageText,
  defaultIds,
  expectedSlots,
  firmware,
  userLibrary,
} from './bank-cases.mjs'
import { programmerRig } from './fake-isp-chip.mjs'
import { syxToFlash } from './syx-decode.mjs'

let groups = 0
const ok = (what) => {
  groups++
  console.log(`ok - ${what}`)
}
const hex = (b) => Buffer.from(b).toString('hex')

// the bank as the firmware's factory_bank_t lays it out, found without the editor's findBank
function bankIn(flash) {
  const magic = [0, 8, 16, 24].map((s) => (BANK_MAGIC >>> s) & 0xff)
  const at = []
  for (let i = 0; i + 4 <= BOOT_START; i++)
    if (magic.every((b, k) => flash[i + k] === b)) at.push(i)
  assert.equal(at.length, 1, `bank magic found ${at.length} times`)
  const [count, capacity, size] = flash.slice(at[0] + 4, at[0] + 7)
  const data = at[0] + BANK_HEADER_LEN
  return {
    header: at[0],
    count,
    capacity,
    size,
    slots: Array.from({ length: count }, (_, i) =>
      hex(flash.slice(data + i * size, data + (i + 1) * size)),
    ),
    room: flash.slice(data + count * size, data + capacity * size),
  }
}

const base = baseImage()
const boot = bootloaderFromHex(bootImageText())
const baseBank = bankIn(base.mem)
assert.deepEqual(
  [baseBank.capacity, baseBank.size],
  [BANK_CAPACITY, CHANNEL_T_LEN],
)

for (const [name, bank] of BANK_CASES) {
  const want = expectedSlots(bank).map((e) =>
    hex(encodeChannel(e.instrument, BANK_LR)),
  )
  const img = withUserBank(
    base,
    bank,
    defaultIds,
    userLibrary,
    INIT_INSTRUMENT_ID,
  )
  if (name === 'shipped')
    assert.equal(img, base, 'the shipped bank sends the image untouched')

  // (a) the image, read back by the editor and by the layout
  assert.deepEqual(readBank(img.mem).map(hex), want, `${name}: readBank`)
  const own = bankIn(img.mem)
  assert.deepEqual(own.slots, want, `${name}: the bank behind the header`)
  assert.ok(
    own.room.every((b) => b === 0),
    `${name}: the unused room is zero`,
  )
  const outside = [...img.mem].findIndex(
    (b, a) =>
      b !== base.mem[a] &&
      a !== own.header + 4 &&
      (a < own.header + BANK_HEADER_LEN ||
        a >= own.header + BANK_HEADER_LEN + BANK_CAPACITY * CHANNEL_T_LEN),
  )
  assert.equal(
    outside,
    -1,
    `${name}: byte 0x${outside.toString(16)} outside the bank changed`,
  )

  // (b) MIDI: the module ends up with the app area of the image, the bank in it
  const viaMidi = syxToFlash(memToFrames(img.mem))
  assert.equal(
    hex(viaMidi.slice(0, BOOT_START)),
    hex(img.mem.slice(0, BOOT_START)),
    `${name}: MIDI flash != image`,
  )
  assert.deepEqual(bankIn(viaMidi).slots, want, `${name}: bank over MIDI`)
}
ok(
  `${BANK_CASES.length} banks (${BANK_CASES.map(([n, b]) => `${n}: ${b.size}`).join(', ')}): image, readBank and the decoded MIDI update agree byte for byte`,
)

// (b) ISP over a simulated ArduinoISP: app only and with the bootloader, EEPROM kept and factory
{
  const runs = [
    [BANK_CASES[3], (i) => appOnly(i, boot), 'keep'],
    [BANK_CASES[4], (i) => withBootloader(i, boot), 'reset'],
  ]
  for (const [[name, bank], shape, eeprom] of runs) {
    const want = expectedSlots(bank).map((e) =>
      hex(encodeChannel(e.instrument, BANK_LR)),
    )
    const img = shape(
      withUserBank(base, bank, defaultIds, userLibrary, INIT_INSTRUMENT_ID),
    )
    const { port, chip } = await programmerRig()
    await flashFirmware(port, img.mem, () => {}, eeprom)
    assert.equal(chip.erases, 1, 'one chip erase')
    assert.deepEqual(
      chip.unexpected,
      [],
      'commands a real ArduinoISP would not take',
    )
    assert.equal(
      hex(chip.flash),
      hex(img.mem),
      `${name}: the chip's flash != the image`,
    )
    assert.deepEqual(bankIn(chip.flash).slots, want, `${name}: bank over ISP`)
    assert.equal(chip.lfuse, 0xff, 'the 16 MHz crystal fuse')
  }
  ok(
    'ISP: the simulated chip holds the image byte for byte, app only and with the bootloader',
  )
}

console.log(`bank-e2e: ${groups} groups passed (firmware ${firmware.id})`)
