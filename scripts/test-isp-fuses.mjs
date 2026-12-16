/*
 * flashFirmware against a fake ArduinoISP + ATmega328PB (stk500v1 over a
 * fake Web Serial port): fuses, lock and EEPROM end states per scenario.
 * Chip erase follows the datasheet: flash and lock reset, EEPROM erased
 * unless hfuse EESAVE (bit 3) is programmed (0).
 */
import assert from 'node:assert/strict'
import {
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
  resetEeprom,
} from '../src/utils/ispFlasher.ts'

let passed = 0
const ok = (name) => {
  passed++
  console.log(`ok - ${name}`)
}
const INSYNC = 0x14
const OK = 0x10

function fakeTarget({
  hfuse,
  lfuse = 0xff,
  eepromFill = 0x42,
  corruptPage = -1,
  dieAfterPages = Infinity,
}) {
  const chip = {
    flash: new Uint8Array(FLASH_SIZE).fill(0x00),
    eeprom: new Uint8Array(1024).fill(eepromFill),
    hfuse,
    lfuse,
    wroteLfuse: false,
    lock: 0xff,
  }
  let addr = 0
  let pages = 0
  let dead = false
  let push
  const readable = new ReadableStream({
    start: (c) => (push = (b) => c.enqueue(new Uint8Array(b))),
  })
  const reply = (...b) => !dead && push([INSYNC, ...b, OK])
  const writable = new WritableStream({
    write(chunk) {
      if (dead) return // a dead link delivers nothing to the chip
      const c = [...chunk]
      switch (c[0]) {
        case 0x30:
        case 0x50:
        case 0x51:
        case 0x42:
          return reply()
        case 0x75:
          return reply(0x1e, 0x95, 0x16)
        case 0x55:
          addr = c[1] | (c[2] << 8)
          return reply()
        case 0x56: {
          const [a, b, , d] = c.slice(1, 5)
          if (a === 0xac && b === 0x80) {
            chip.flash.fill(0xff)
            chip.lock = 0xff
            if (chip.hfuse & BOARD_HFUSE_EESAVE) chip.eeprom.fill(0xff)
            return reply(0)
          }
          if (a === 0x50 && b === 0x00) return reply(chip.lfuse)
          if (a === 0xac && b === 0xa0) {
            chip.lfuse = d
            chip.wroteLfuse = true
            return reply(0)
          }
          if (a === 0x58 && b === 0x08) return reply(chip.hfuse)
          if (a === 0xac && b === 0xa8) {
            chip.hfuse = d
            return reply(0)
          }
          if (a === 0x58 && b === 0x00) return reply(chip.lock | 0xc0)
          if (a === 0xac && b === 0xe0) {
            chip.lock &= d
            return reply(0)
          }
          throw new Error(
            `unexpected universal ${c.map((x) => x.toString(16))}`,
          )
        }
        case 0x64: {
          const n = (c[1] << 8) | c[2]
          const mem = c[3]
          const data = c.slice(4, 4 + n)
          if (mem === 0x46) {
            if (++pages > dieAfterPages) {
              dead = true
              return
            }
            const base = addr * 2
            chip.flash.set(data, base)
            if (base / 128 === corruptPage) chip.flash[base] ^= 0x01
          } else chip.eeprom.set(data, addr * 2)
          return reply()
        }
        case 0x74: {
          const n = (c[1] << 8) | c[2]
          return reply(
            ...(c[3] === 0x45 ? chip.eeprom : chip.flash).slice(
              addr * 2,
              addr * 2 + n,
            ),
          )
        }
        default:
          throw new Error(`unexpected stk500 cmd 0x${c[0].toString(16)}`)
      }
    },
  })
  return { port: { readable, writable, setSignals: async () => {} }, chip }
}

const image = (withBoot) => {
  const mem = new Uint8Array(FLASH_SIZE).fill(0xff)
  for (let i = 0; i < 4000; i++) mem[i] = (i * 7) & 0xff
  if (withBoot) mem.fill(0x5a, BOOT_START, BOOT_START + 700)
  return mem
}
const noop = () => {}

{
  const { port, chip } = fakeTarget({ hfuse: 0xde })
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
  const { port, chip } = fakeTarget({ hfuse: 0xdc })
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
  const { port, chip } = fakeTarget({ hfuse: 0xd6 }) // EESAVE already programmed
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
  const { port, chip } = fakeTarget({ hfuse: 0xde, lfuse: 0x62 }) // virgin chip: internal 1 MHz
  const r = await flashFirmware(port, image(true), noop, 'reset')
  assert.equal(r.lfuseBefore, 0x62, 'read the virgin lfuse before erase')
  assert.equal(r.lfuseAfter, 0xff, 'lfuse set to the crystal value')
  assert.equal(chip.lfuse, 0xff, 'the chip actually received the write')
  assert.equal(chip.wroteLfuse, true, 'a write happened')
  ok('virgin lfuse 0x62 -> 0xFF (revives the module)')
}

{
  const { port, chip } = fakeTarget({ hfuse: 0xdc, lfuse: 0xff })
  const r = await flashFirmware(port, image(true), noop, 'keep')
  assert.equal(r.lfuseBefore, 0xff, 'read the already-correct lfuse')
  assert.equal(r.lfuseAfter, 0xff, 'stays correct')
  assert.equal(
    chip.wroteLfuse,
    false,
    'no needless fuse write when already correct',
  )
  ok('correct lfuse 0xFF is left untouched')
}

{
  const { port, chip } = fakeTarget({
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
  const { port, chip } = fakeTarget({ hfuse: 0xde, dieAfterPages: 5 })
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
    const { port, chip } = fakeTarget({ hfuse: 0xd6 })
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
    const { port, chip } = fakeTarget({ hfuse: 0xd6 })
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
    const { port, chip } = fakeTarget({ hfuse: 0xd6 })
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
console.log(`\n${passed} passed`)
