/*
 * flashFirmware against a fake ArduinoISP + ATmega328PB (stk500v1 over a
 * fake Web Serial port): fuses, lock and EEPROM end states per scenario.
 * Chip erase follows the datasheet: flash and lock reset, EEPROM erased
 * unless hfuse EESAVE (bit 3) is programmed (0).
 */
import assert from 'node:assert/strict'
import {
  BOARD_EFUSE,
  BOARD_HFUSE_EESAVE,
  BOOT_LOCK_BITS,
  BOOT_START,
} from '../src/utils/bootProtocol.gen.ts'
import {
  CAL_MAGIC,
  CAL_MAGIC_ADDRESS,
  CALIBRATION_ADDRESS,
  CALIBRATION_BYTES,
  LEGACY_CAL_EEPROM_MAGIC,
  LEGACY_CALIBRATION_ADDRESS,
  MAGIC_ADDRESS,
} from '../src/utils/eepromLayout.gen.ts'
import {
  FLASH_SIZE,
  flashFirmware,
  IspError,
  PAGE,
  resetEeprom,
} from '../src/utils/ispFlasher.ts'

import { programmerRig } from './fake-isp-chip.mjs'

let passed = 0
const ok = (name) => {
  passed++
  console.log(`ok - ${name}`)
}
// the shared simulated Uno + 328PB; corruptPage: a page index whose first bit won't stick,
// dieAfterPages: the link dies on the next flash page
const fakeTarget = async ({
  hfuse,
  lfuse = 0xff,
  eepromFill = 0x42,
  corruptPage = -1,
  dieAfterPages = Infinity,
}) => {
  const { port, chip } = await programmerRig({
    hfuse,
    lfuse,
    eeprom: new Uint8Array(1024).fill(eepromFill),
    flipAt: corruptPage >= 0 ? corruptPage * PAGE : undefined,
    fault: Number.isFinite(dieAfterPages)
      ? { kind: 'cut', on: 'page', at: dieAfterPages + 1 }
      : undefined,
  })
  rigs.push(chip)
  return { port, chip }
}
const rigs = []

const image = (withBoot) => {
  const mem = new Uint8Array(FLASH_SIZE).fill(0xff)
  for (let i = 0; i < 4000; i++) mem[i] = (i * 7) & 0xff
  if (withBoot) mem.fill(0x5a, BOOT_START, BOOT_START + 700)
  return mem
}
const noop = () => {}

{
  const { port, chip } = await fakeTarget({ hfuse: 0xde })
  const _r = await flashFirmware(port, image(true), noop, 'keep')
  assert.equal(chip.hfuse, 0xdc, 'boot bits set, EESAVE back to unprogrammed')
  assert.equal(chip.lock & 0x3f, BOOT_LOCK_BITS & 0x3f)
  assert.ok(
    chip.eeprom.every((b) => b === 0x42),
    'EEPROM survived the chip erase',
  )
  assert.deepEqual(chip.flash, image(true), 'flash == image')
  ok('keep + bootloader: hfuse 0xde -> 0xdc, lock set, EEPROM intact')
}

{
  const { port, chip } = await fakeTarget({ hfuse: 0xdc })
  const r = await flashFirmware(port, image(false), noop, 'reset')
  assert.equal(r.bootloader, false)
  assert.equal(chip.hfuse, 0xdd, 'BOOTRST off for an app-only image')
  assert.equal(chip.lock, 0xff, 'no lock without bootloader')
  assert.ok(
    chip.eeprom
      .slice(MAGIC_ADDRESS, MAGIC_ADDRESS + 2)
      .every((b) => b === 0xff),
    'magic clobbered: factory bank reseeds',
  )
  assert.ok(
    chip.eeprom.slice(CALIBRATION_ADDRESS).every((b) => b === 0x42),
    'the calibration must survive a factory reset',
  )
  assert.ok(
    chip.eeprom.slice(0, MAGIC_ADDRESS).every((b) => b === 0x42),
    'only the magic is clobbered, the rest is reseeded by the firmware',
  )
  ok(
    'factory + app only: hfuse 0xdc -> 0xdd, calibration kept, magic clobbered, no lock',
  )
}

{
  const { port, chip } = await fakeTarget({ hfuse: 0xd6 }) // EESAVE already programmed
  await flashFirmware(port, image(false), noop, 'reset')
  assert.ok(
    chip.eeprom
      .slice(MAGIC_ADDRESS, MAGIC_ADDRESS + 2)
      .every((b) => b === 0xff),
    'magic clobbered: factory bank reseeds',
  )
  assert.equal(
    chip.hfuse & BOARD_HFUSE_EESAVE,
    0,
    "the unit's own EESAVE is kept",
  )
  ok('factory on an EESAVE unit: magic clobbered, fuse respected')
}

{
  const { port, chip } = await fakeTarget({ hfuse: 0xde, lfuse: 0x62 }) // virgin chip: internal 1 MHz
  const r = await flashFirmware(port, image(true), noop, 'reset')
  assert.equal(r.lfuseBefore, 0x62, 'read the virgin lfuse before erase')
  assert.equal(r.lfuseAfter, 0xff, 'lfuse set to the crystal value')
  assert.equal(chip.lfuse, 0xff, 'the chip actually received the write')
  assert.equal(chip.lfuseWrites.length > 0, true, 'a write happened')
  ok('virgin lfuse 0x62 -> 0xFF (revives the module)')
}

{
  const { port, chip } = await fakeTarget({ hfuse: 0xdc, lfuse: 0xff })
  const r = await flashFirmware(port, image(true), noop, 'keep')
  assert.equal(r.lfuseBefore, 0xff, 'read the already-correct lfuse')
  assert.equal(r.lfuseAfter, 0xff, 'stays correct')
  assert.equal(
    chip.lfuseWrites.length > 0,
    false,
    'no needless fuse write when already correct',
  )
  ok('correct lfuse 0xFF is left untouched')
}

{
  const { port, chip } = await fakeTarget({
    hfuse: 0xde,
    lfuse: 0x62,
    corruptPage: 3,
  })
  await assert.rejects(
    () => flashFirmware(port, image(true), noop, 'keep'),
    (e) => e instanceof IspError && e.chip === 'bootloader',
    'an app page that does not verify leaves a module that starts in its bootloader',
  )
  assert.equal(
    chip.lfuse,
    0xff,
    'the bootloader verified: the clock is set so it can run',
  )
  assert.equal(
    chip.hfuse,
    0xdc,
    'boot bits set over the verified bootloader, EESAVE restored',
  )
  assert.ok(
    chip.flash.subarray(0, 128).every((b) => b === 0xff),
    'page 0 never written: the bootloader waits',
  )
  assert.equal(chip.lock, 0xff, 'verify failed: no lock')
  ok(
    'app verify failure: bootloader, clock and boot bits in place, page 0 erased, no lock',
  )
}

{
  const { port, chip } = await fakeTarget({ hfuse: 0xde, dieAfterPages: 5 })
  await assert.rejects(
    () => flashFirmware(port, image(true), noop, 'keep'),
    (e) =>
      e instanceof IspError &&
      e.chip === 'needs-icsp' &&
      /hfuse left at 0x[0-9a-f]+/.test(e.message),
  )
  assert.equal(
    chip.hfuse,
    0xde & ~BOARD_HFUSE_EESAVE,
    'dead link: restore impossible, only EESAVE left programmed',
  )
  assert.equal(chip.lock, 0xff)
  ok(
    'link dies inside the bootloader: needs ICSP, says which hfuse it left (EESAVE programmed, boot bits untouched)',
  )
}

{
  const { port, chip } = await programmerRig({
    hfuse: 0xdc,
    lfuse: 0xff,
    efuseStuck: true,
    eeprom: new Uint8Array(1024).fill(0x42),
  })
  rigs.push(chip)
  await assert.rejects(
    () => flashFirmware(port, image(true), noop, 'keep'),
    (e) =>
      e instanceof IspError &&
      e.chip === 'bootloader' &&
      /efuse verify failed/.test(e.message),
    'an efuse write that does not land must fail the flash, naming it',
  )
  assert.equal(
    chip.efuseWrites.length,
    1,
    'one efuse write, then the read-back',
  )
  ok(
    'efuse write that does not land: read back, flash fails, the bootloader waits',
  )
}

{
  const { port, chip } = await fakeTarget({ hfuse: 0xdc })
  chip.efuse = BOARD_EFUSE & 0x0f
  const r = await flashFirmware(port, image(true), noop, 'keep')
  assert.equal(
    r.efuseBefore,
    BOARD_EFUSE,
    'read the brown-out fuse already set',
  )
  assert.equal(chip.efuseWrites.length, 0, 'no needless efuse write')
  ok('brown-out fuse already set is left untouched')
}

// a v2.1 unit keeps its calibration at the legacy slot under the legacy magic;
// fw 2.2 migrates it only if that magic survives, so the factory reset must move it first
{
  const le16 = (v) => [v & 0xff, v >> 8]
  const cal = Array.from(
    { length: CALIBRATION_BYTES },
    (_, i) => (i * 13 + 5) & 0xff,
  )
  const v21 = (chip) => {
    chip.eeprom.set(cal, LEGACY_CALIBRATION_ADDRESS)
    chip.eeprom.set(le16(LEGACY_CAL_EEPROM_MAGIC), MAGIC_ADDRESS)
    chip.eeprom.fill(0xff, CALIBRATION_ADDRESS) // v2.1 never wrote the new slot
  }
  const slot = (chip) => [
    ...chip.eeprom.slice(
      CALIBRATION_ADDRESS,
      CALIBRATION_ADDRESS + CALIBRATION_BYTES,
    ),
  ]
  const calMagic = (chip) =>
    chip.eeprom[CAL_MAGIC_ADDRESS] | (chip.eeprom[CAL_MAGIC_ADDRESS + 1] << 8)

  for (const [how, run] of [
    [
      'flash + factory',
      (port) => flashFirmware(port, image(true), noop, 'reset'),
    ],
    ['Erase EEPROM', (port) => resetEeprom(port, noop)],
  ]) {
    const { port, chip } = await fakeTarget({ hfuse: 0xd6 })
    v21(chip)
    await run(port)
    assert.deepEqual(
      slot(chip),
      cal,
      `${how} on a v2.1 unit: the legacy calibration must land in the new slot`,
    )
    assert.equal(
      calMagic(chip),
      CAL_MAGIC,
      `${how} on a v2.1 unit: CAL_MAGIC must mark the new slot valid`,
    )
    assert.deepEqual(
      [...chip.eeprom.slice(MAGIC_ADDRESS, MAGIC_ADDRESS + 2)],
      [0xff, 0xff],
      `${how}: magic still clobbered`,
    )
    ok(
      `${how} on a v2.1 unit rescues the calibration before clobbering the magic`,
    )
  }

  {
    const { port, chip } = await fakeTarget({ hfuse: 0xd6 })
    v21(chip)
    const migrated = cal.map((b) => b ^ 0x5a)
    chip.eeprom.set(migrated, CALIBRATION_ADDRESS)
    chip.eeprom.set(le16(CAL_MAGIC), CAL_MAGIC_ADDRESS)
    await resetEeprom(port, noop)
    assert.deepEqual(
      slot(chip),
      migrated,
      'an already migrated calibration is never overwritten by the legacy slot',
    )
    ok('already migrated: the new slot is left alone')
  }

  {
    const { port, chip } = await fakeTarget({ hfuse: 0xd6 })
    chip.eeprom.set(cal, LEGACY_CALIBRATION_ADDRESS)
    chip.eeprom.set([0x12, 0x34], MAGIC_ADDRESS) // not the legacy layout: 672 is not a calibration
    const before = slot(chip)
    await resetEeprom(port, noop)
    assert.deepEqual(
      slot(chip),
      before,
      'without the legacy magic, 672 is not copied',
    )
    ok('unknown layout: nothing rescued')
  }
}
const odd = rigs.flatMap((c) => c.unexpected)
assert.deepEqual(odd, [], 'commands a real ArduinoISP + 328PB would not take')
console.log(`\n${passed} passed`)
