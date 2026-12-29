/*
 * Every ICSP path of System against a simulated module (scripts/fake-isp-chip.mjs): fixed
 * start x path rows, then a seeded fuzz over start states, images and faults, judged by
 * invariants and by what the module would do at power-up.
 * FUZZ_SECONDS (default 15) and FUZZ_SEED (default 2612); FUZZ_SECONDS=600 for a long run.
 */
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import {
  appOnly,
  bootloaderFromHex,
  imageFromHex,
  withBootloader,
} from '../src/flasher/firmwareCatalog.ts'
import * as BP from '../src/utils/bootProtocol.gen.ts'
import * as EL from '../src/utils/eepromLayout.gen.ts'
import {
  flashFirmware,
  ISP_TIMING,
  IspError,
  parseIntelHex,
  readModule,
  resetEeprom,
  Stk500,
} from '../src/utils/ispFlasher.ts'
import { flashUno } from '../src/utils/unoLoader.ts'
import { makeFakeUno, powerUp } from './fake-isp-chip.mjs'
import { installVirtualClock } from './virtual-clock.mjs'

const CLOCK = { now: installVirtualClock().now }
const K = { ...BP, ...EL }
const read = (f) =>
  readFileSync(new URL(`../public/firmware/${f}`, import.meta.url), 'utf8')
const manifest = JSON.parse(read('manifest.json'))
const BOOT = bootloaderFromHex(read(manifest.bootloader))
const [NEW, OLD] = manifest.firmwares
  .filter((f) => !f.dev)
  .map((f) => imageFromHex(read(f.file)))
const IMG = withBootloader(NEW, BOOT).mem
const IMG_OLD = withBootloader(OLD, BOOT).mem
const UNO = parseIntelHex(read(manifest.uno)).mem
const noop = () => {}
const le16 = (v) => [v & 0xff, v >> 8]
const CAL = [K.CALIBRATION_ADDRESS, K.CALIBRATION_ADDRESS + K.CALIBRATION_BYTES]
const slice = (m, [a, b]) => [...m.slice(a, b)]
const u16 = (m, a) => m[a] | (m[a + 1] << 8)

let passed = 0
const ok = (name) => {
  passed++
  console.log(`ok - ${name}`)
}

function userEeprom(legacy = false) {
  const e = new Uint8Array(1024).map((_, i) => (i * 7 + 3) & 0xff)
  const cal = Array.from(
    { length: K.CALIBRATION_BYTES },
    (_, i) => (i * 13 + 5) & 0xff,
  )
  if (legacy) {
    e.set(cal, K.LEGACY_CALIBRATION_ADDRESS)
    e.set(le16(K.LEGACY_CAL_EEPROM_MAGIC), K.MAGIC_ADDRESS)
    e.fill(0xff, K.CALIBRATION_ADDRESS)
  } else {
    e.set(le16(K.EEPROM_MAGIC), K.MAGIC_ADDRESS)
    e.set(cal, K.CALIBRATION_ADDRESS)
    e.set(le16(K.CAL_MAGIC), K.CAL_MAGIC_ADDRESS)
  }
  return e
}
// a programmer Uno with its sketch, wired to a module
const rig = (o) =>
  makeFakeUno(K, { unoFlash: UNO, unoSketch: UNO, ...CLOCK, ...o })
const START = {
  virgin: () => rig({}),
  'in use, EESAVE off': () =>
    rig({
      lfuse: 0xff,
      hfuse: 0xdc,
      lock: 0xef,
      flash: IMG_OLD,
      eeprom: userEeprom(),
    }),
  'in use, EESAVE on': () =>
    rig({
      lfuse: 0xff,
      hfuse: 0xd4,
      lock: 0xef,
      flash: IMG_OLD,
      eeprom: userEeprom(),
    }),
  'no bootloader (0xDE)': () =>
    rig({
      lfuse: 0xff,
      hfuse: 0xde,
      flash: withBootloader(OLD, BOOT).mem.fill(0xff, K.BOOT_START),
      eeprom: userEeprom(),
    }),
  'v2.1 legacy slot': () =>
    rig({
      lfuse: 0xff,
      hfuse: 0xdc,
      lock: 0xef,
      flash: IMG_OLD,
      eeprom: userEeprom(true),
    }),
}

// the shipped reply window, timed on the virtual clock: load on the machine cannot close it early
{
  const r = makeFakeUno(K, CLOCK)
  await r.port.open({ baudRate: 38400 })
  const stk = new Stk500(r.port)
  const t = CLOCK.now()
  await assert.rejects(() => stk.sync(), /sync failed: \[\]/)
  const waited = CLOCK.now() - t
  assert.ok(
    waited >= ISP_TIMING.replyMs &&
      waited <= ISP_TIMING.replyMs + ISP_TIMING.pollMs,
    `a silent Uno was given up on after ${waited} virtual ms, not the ${ISP_TIMING.replyMs} ms reply window`,
  )
  await stk.close()
  ok(
    `a silent Uno times out after ${waited} virtual ms (reply window ${ISP_TIMING.replyMs} ms)`,
  )
}

// reset = isp_flash.reset_image (cv2612_fw): the shared vectors pin both implementations
const vectors = JSON.parse(
  readFileSync(
    new URL('./fixtures/eeprom-reset-vectors.json', import.meta.url),
    'utf8',
  ),
)
const hexBytes = (h) => Uint8Array.from(h.match(/../g), (x) => parseInt(x, 16))
for (const v of vectors) {
  for (const [how, run] of [
    ['Reset patches (no firmware)', (r) => resetEeprom(r.port, noop)],
    ['flash + reset', (r) => flashFirmware(r.port, IMG, noop, 'reset')],
  ]) {
    const r = rig({
      lfuse: 0xff,
      hfuse: 0xdc,
      flash: IMG_OLD,
      eeprom: hexBytes(v.before),
    })
    await r.port.open({ baudRate: 38400 })
    await run(r)
    assert.deepEqual(
      [...r.chip.eeprom],
      [...hexBytes(v.after)],
      `${how} on "${v.name}" must write what isp_flash.reset_image writes`,
    )
  }
}
ok(`${vectors.length} EEPROM reset vectors: the editor writes the CLI's bytes`)

// fixed rows
for (const [sname, mk] of Object.entries(START))
  for (const mode of ['keep', 'reset']) {
    const r = mk()
    const before = r.chip.eeprom.slice()
    await r.port.open({ baudRate: 38400 })
    const res = await flashFirmware(r.port, IMG, noop, mode)
    assert.deepEqual(
      r.chip.unexpected,
      [],
      `${sname} / ${mode}: commands a real ArduinoISP would not take`,
    )
    const tag = `${sname} / ${mode}`
    assert.deepEqual([...r.chip.flash], [...IMG], `${tag}: flash`)
    assert.equal(
      powerUp(r.chip, K, IMG, r.clockHz),
      'app',
      `${tag}: powers up into the app`,
    )
    assert.equal(r.chip.lfuse, K.BOARD_LFUSE, `${tag}: clock fuse`)
    assert.equal(r.chip.efuse | 0xf0, K.BOARD_EFUSE, `${tag}: brown-out fuse`)
    assert.equal(
      res.efuseAfter,
      K.BOARD_EFUSE,
      `${tag}: the result reports the brown-out fuse`,
    )
    assert.equal(r.chip.lock & 0x3f, K.BOOT_LOCK_BITS & 0x3f, `${tag}: lock`)
    const startH = mk().chip.hfuse
    assert.equal(
      r.chip.hfuse,
      (startH & ~K.BOOT_HFUSE_MASK) | K.BOOT_HFUSE_BITS,
      `${tag}: hfuse = boot bits, EESAVE as it was`,
    )
    if (mode === 'keep')
      assert.deepEqual(
        [...r.chip.eeprom],
        [...before],
        `${tag}: EEPROM untouched`,
      )
    else {
      assert.deepEqual(
        slice(r.chip.eeprom, [K.MAGIC_ADDRESS, K.MAGIC_ADDRESS + 2]),
        [0xff, 0xff],
        `${tag}: magic clobbered`,
      )
      if (sname === 'v2.1 legacy slot')
        assert.deepEqual(
          slice(r.chip.eeprom, CAL),
          slice(before, [
            K.LEGACY_CALIBRATION_ADDRESS,
            K.LEGACY_CALIBRATION_ADDRESS + K.CALIBRATION_BYTES,
          ]),
          `${tag}: legacy calibration rescued`,
        )
      else
        assert.deepEqual(
          slice(r.chip.eeprom, CAL),
          slice(before, CAL),
          `${tag}: calibration kept`,
        )
    }
    assert.equal(
      res.calibrated,
      u16(before, K.CAL_MAGIC_ADDRESS) === K.CAL_MAGIC,
      `${tag}: calibrated flag`,
    )
  }
ok(
  '5 starts x 2 EEPROM options: new app + bootloader, clock, brown-out and boot fuses, lock, EEPROM as chosen',
)

// a cut at each step of the flash: what the module does matches what the page says
{
  const pagesOf = (from, to) => {
    let n = 0
    for (let a = from; a < to; a += 128)
      if (IMG.subarray(a, a + 128).some((b) => b !== 0xff)) n++
    return n
  }
  const boot = pagesOf(K.BOOT_START, 32768)
  const app = pagesOf(128, K.BOOT_START)
  // units on a virgin: EESAVE fuse, erase, boot pages, boot fuse, clock fuse, brown-out fuse,
  // app pages, page 0, hfuse, lock
  const steps = [
    ['the EESAVE fuse write', 1, 'untouched', null],
    ['the chip erase', 2, 'needs-icsp', 'dead'],
    ['the first bootloader page', 3, 'needs-icsp', 'dead'],
    ['the boot fuse write', 3 + boot, 'needs-icsp', 'dead'],
    ['the clock fuse write', 4 + boot, 'needs-icsp', 'dead: clock'],
    ['the brown-out fuse write', 5 + boot, 'bootloader', 'blue'],
    ['the first app page', 6 + boot, 'bootloader', 'blue'],
    ['the last app page', 5 + boot + app, 'bootloader', 'blue'],
    ['page 0', 6 + boot + app, 'bootloader', 'blue'],
    ['the final hfuse write', 7 + boot + app, 'app', 'app'],
    ['the lock write', 8 + boot + app, 'app', 'app'],
  ]
  for (const [what, at, said, does] of steps)
    for (const kind of ['cut', 'unplug']) {
      const r = rig({ fault: { kind, at } })
      await r.port.open({ baudRate: 38400 })
      const e = await flashFirmware(r.port, IMG, noop, 'keep').then(
        () => null,
        (x) => x,
      )
      assert.ok(e instanceof IspError, `${kind} at ${what}: must fail`)
      assert.equal(
        e.chip,
        said,
        `${kind} at ${what}: the page says "${e.chip}"`,
      )
      const now = powerUp(r.chip, K, IMG, r.clockHz)
      if (does)
        assert.ok(
          now.startsWith(does),
          `${kind} at ${what}: the module would ${now}, expected ${does}`,
        )
    }
  ok(
    `a cut or unplug at each of ${steps.length} flash steps: the page's verdict matches the module`,
  )
  // a bit that does not stick: in the bootloader nothing past it runs; in the app the bootloader waits
  for (const [what, at, said, does] of [
    ['a bootloader page', 3, 'needs-icsp', 'dead'],
    ['an app page', 6 + boot, 'bootloader', 'blue'],
  ]) {
    const r = rig({ fault: { kind: 'flip', at } })
    await r.port.open({ baudRate: 38400 })
    const e = await flashFirmware(r.port, IMG, noop, 'keep').then(
      () => null,
      (x) => x,
    )
    const now = powerUp(r.chip, K, IMG, r.clockHz)
    assert.ok(
      e instanceof IspError && e.chip === said,
      `bad bit in ${what}: the page says ${e?.chip}`,
    )
    assert.ok(
      now.startsWith(does),
      `bad bit in ${what}: the module would ${now}`,
    )
    assert.equal(
      r.chip.lfuseWrites.length,
      said === 'needs-icsp' ? 0 : 1,
      `bad bit in ${what}: clock fuse writes`,
    )
  }
  ok(
    'a page that does not verify: bootloader -> no clock fuse, needs ICSP; app -> the bootloader waits',
  )
}

// an image whose boot section is not this bootloader is refused before anything is touched
{
  const big = imageFromHex(read(manifest.firmwares.find((f) => !f.dev).file))
  big.mem.fill(0x11, K.BOOT_START, K.BOOT_START + 16)
  big.hasBootloader = true
  assert.throws(() => withBootloader(big, BOOT), /not the MIDI bootloader/)
  assert.throws(() => appOnly(big, BOOT), /not the MIDI bootloader/)
  assert.equal(
    withBootloader(withBootloader(NEW, BOOT), BOOT).mem.join(),
    IMG.join(),
    'an image with this bootloader stays as it is',
  )
  ok(
    'an app reaching into the boot section is refused; one carrying this bootloader passes',
  )
}

// read module: what a user sees
{
  const r = START['in use, EESAVE off']()
  await r.port.open({ baudRate: 38400 })
  const m = await readModule(r.port, noop)
  assert.equal(
    m.app,
    `${OLD.mem.length && manifest.firmwares.filter((f) => !f.dev)[1].version}`,
  )
  assert.match(m.bootloader, /^v\d+$/)
  assert.ok(
    m.calibrated && m.patchesValid && m.clockOk && m.bootFuses && !m.eepromKept,
  )
  assert.ok(
    !m.brownOutOk,
    'a unit flashed before the brown-out fuse reads as off',
  )
  const v = START.virgin()
  await v.port.open({ baudRate: 38400 })
  const mv = await readModule(v.port, noop)
  assert.ok(
    mv.app === null && mv.bootloader === null && !mv.clockOk && !mv.calibrated,
  )
  const f = START['in use, EESAVE off']()
  await f.port.open({ baudRate: 38400 })
  await flashFirmware(f.port, IMG, noop, 'keep')
  await f.port.close()
  await f.port.open({ baudRate: 38400 })
  const mf = await readModule(f.port, noop)
  assert.ok(
    mf.brownOutOk,
    `after an ICSP flash: efuse 0x${mf.efuse.toString(16)}`,
  )
  ok(
    `Read module: in use -> ${m.app} + bootloader ${m.bootloader}, calibrated, brown-out off until flashed; virgin -> empty, 1 MHz, not calibrated`,
  )
  // a test build reads with its variant, and its release line for the target
  const variant = imageFromHex(
    readFileSync(
      new URL('./fixtures/variant-stamp.hex', import.meta.url),
      'utf8',
    ),
  )
  const t = START['in use, EESAVE off']()
  await t.port.open({ baudRate: 38400 })
  await flashFirmware(t.port, withBootloader(variant, BOOT).mem, noop, 'keep')
  await t.port.close()
  await t.port.open({ baudRate: 38400 })
  const mt = await readModule(t.port, noop)
  assert.equal(mt.app, 'v2.8-scene')
  assert.deepEqual(mt.appStamp, { version: 'v2.8', variant: '-scene' })
  ok(`Read module: a variant build -> ${mt.app}`)
}

// "Patches and settings: stored" for every layout the firmware loads in place, and only those
{
  for (const magic of [
    ...K.MAGICS_LOADED_IN_PLACE,
    K.MAGICS_LOADED_IN_PLACE[0] - 1,
    0x1234,
  ]) {
    const e = userEeprom()
    e.set(le16(magic), K.MAGIC_ADDRESS)
    const r = rig({
      lfuse: 0xff,
      hfuse: 0xdc,
      lock: 0xef,
      flash: IMG_OLD,
      eeprom: e,
    })
    await r.port.open({ baudRate: 38400 })
    const m = await readModule(r.port, noop)
    assert.equal(
      m.patchesValid,
      K.MAGICS_LOADED_IN_PLACE.includes(magic),
      `magic 0x${magic.toString(16)}`,
    )
  }
  assert.ok(K.MAGICS_LOADED_IN_PLACE.includes(K.EEPROM_MAGIC))
  ok(
    `Read module: patches reported stored for magics ${K.MAGICS_LOADED_IN_PLACE.map((v) => `0x${v.toString(16)}`).join(', ')}, not for others`,
  )
}

// the Uno: a blank one does not answer as a programmer; loading the sketch fixes that
{
  const r = makeFakeUno(K, { ...CLOCK, unoSketch: UNO })
  await r.port.open({ baudRate: 38400 })
  await assert.rejects(
    () => flashFirmware(r.port, IMG, noop, 'keep'),
    (e) => e instanceof IspError && e.chip === 'untouched',
  )
  await r.port.close()
  await r.port.open({ baudRate: 115200 })
  await flashUno(r.port, UNO, noop)
  await r.port.close()
  await r.port.open({ baudRate: 38400 })
  await flashFirmware(r.port, IMG, noop, 'keep')
  assert.equal(powerUp(r.chip, K, IMG, r.clockHz), 'app')
  ok(
    'a blank Uno is refused untouched; after loading the sketch from the page the module flashes',
  )
}

// refusals before the erase, and a plain error from the link reported as untouched
{
  const untouched = (re) => (e) =>
    e instanceof IspError && e.chip === 'untouched' && re.test(e.message)
  const r = START['in use, EESAVE off']()
  await r.port.open({ baudRate: 38400 })
  const before = [...r.chip.flash]
  await assert.rejects(
    () => flashFirmware(r.port, IMG.slice(0, 1024), noop, 'keep'),
    untouched(/expected/),
  )
  await assert.rejects(
    () =>
      flashFirmware(
        r.port,
        new Uint8Array(IMG.length).fill(0xff),
        noop,
        'keep',
      ),
    untouched(/too small/),
  )
  assert.equal(r.chip.erases, 0, 'a refused image erased the chip')
  assert.deepEqual(
    [...r.chip.flash],
    before,
    'a refused image touched the flash',
  )
  for (const run of [resetEeprom, readModule]) {
    const off = rig({ connected: false })
    await off.port.open({ baudRate: 38400 })
    await assert.rejects(() => run(off.port, noop), untouched(/signature/))
  }
  ok(
    'a wrong-size or empty image is refused before the erase; no module on the cable: Erase and Read say untouched',
  )
}

// the Uno sketch: a silent bootloader and a page that does not verify are both reported
{
  const r = makeFakeUno(K, CLOCK)
  await r.port.open({ baudRate: 38400 })
  await assert.rejects(() => flashUno(r.port, UNO, noop), /did not answer/)
  const store = r.uno.flash.set.bind(r.uno.flash)
  r.uno.flash.set = (bytes, at) =>
    store(
      bytes.map((b, i) => (at + i ? b : b ^ 1)),
      at,
    )
  await r.port.close()
  await r.port.open({ baudRate: 115200 })
  await assert.rejects(
    () => flashUno(r.port, UNO, noop),
    /did not verify \(1 pages\)/,
  )
  ok(
    'loading the Uno sketch: no answer and a failed verify are errors, not a done',
  )
}

// fuzz
const seed = Number(process.env.FUZZ_SEED ?? 2612)
const seconds = Number(process.env.FUZZ_SECONDS ?? 15)
let s = seed >>> 0
const rnd = () => {
  s = (s + 0x6d2b79f5) >>> 0
  let t = s
  t = Math.imul(t ^ (t >>> 15), t | 1)
  t ^= t + Math.imul(t ^ (t >>> 7), t | 61)
  return ((t ^ (t >>> 14)) >>> 0) / 4294967296
}
const pick = (a) => a[Math.floor(rnd() * a.length)]
const bytes = (n) =>
  Uint8Array.from({ length: n }, () => Math.floor(rnd() * 256))
const outcomes = new Map()
const count = (k) => outcomes.set(k, (outcomes.get(k) ?? 0) + 1)
const t0 = Date.now()
let runs = 0
while (Date.now() - t0 < seconds * 1000) {
  runs++
  const hfuse =
    (Math.floor(rnd() * 256) | K.BOARD_HFUSE_RSTDISBL) & ~K.BOARD_HFUSE_SPIEN
  const lfuse = pick([
    K.BOARD_LFUSE_BLANK,
    K.BOARD_LFUSE,
    K.BOARD_LFUSE,
    0xe2,
    Math.floor(rnd() * 256),
  ])
  const ek = pick(['garbage', 'user', 'legacy', 'blank', 'half-cal'])
  const eeprom =
    ek === 'garbage'
      ? bytes(1024)
      : ek === 'blank'
        ? new Uint8Array(1024).fill(0xff)
        : userEeprom(ek === 'legacy')
  if (ek === 'half-cal')
    eeprom.fill(
      0xff,
      K.CALIBRATION_ADDRESS + Math.floor(rnd() * K.CALIBRATION_BYTES),
      K.CAL_MAGIC_ADDRESS,
    )
  const flash = pick([IMG_OLD, new Uint8Array(32768).fill(0xff), bytes(32768)])
  const kind = pick([null, 'cut', 'cut', 'unplug', 'flip', 'garbage'])
  const at = 1 + Math.floor(rnd() * 320)
  const r = rig({
    lfuse,
    hfuse,
    efuse: pick([K.BOARD_EFUSE_BLANK, K.BOARD_EFUSE, Math.floor(rnd() * 256)]),
    lock: Math.floor(rnd() * 256),
    flash,
    eeprom,
    fault: kind ? { kind, at } : undefined,
  })
  const mode = pick(['keep', 'reset'])
  const op = pick(['flash', 'flash', 'flash', 'reset-only'])
  const before = {
    ...r.chip,
    flash: r.chip.flash.slice(),
    eeprom: r.chip.eeprom.slice(),
  }
  const aliveBefore = r.chip.connected && r.clockHz(lfuse) / 4 >= 1e6 / 6
  const tag = `run ${runs} (seed ${seed}): ${op} ${mode} start h${hfuse.toString(16)} l${lfuse.toString(16)} ${ek} fault ${kind}@${at}`
  await r.port.open({ baudRate: 38400 })
  let err = null
  try {
    if (op === 'flash') await flashFirmware(r.port, IMG, noop, mode)
    else await resetEeprom(r.port, noop)
  } catch (e) {
    err = e
  }
  const c = r.chip
  const state = powerUp(c, K, IMG, r.clockHz)
  const calSame =
    slice(c.eeprom, CAL).join() === slice(before.eeprom, CAL).join() &&
    u16(c.eeprom, K.CAL_MAGIC_ADDRESS) ===
      u16(before.eeprom, K.CAL_MAGIC_ADDRESS)
  const legacyStart =
    u16(before.eeprom, K.MAGIC_ADDRESS) === K.LEGACY_CAL_EEPROM_MAGIC &&
    u16(before.eeprom, K.CAL_MAGIC_ADDRESS) !== K.CAL_MAGIC
  const rescued =
    slice(c.eeprom, CAL).join() ===
    slice(before.eeprom, [
      K.LEGACY_CALIBRATION_ADDRESS,
      K.LEGACY_CALIBRATION_ADDRESS + K.CALIBRATION_BYTES,
    ]).join()
  const legacyIntact =
    slice(c.eeprom, [
      K.LEGACY_CALIBRATION_ADDRESS,
      K.LEGACY_CALIBRATION_ADDRESS + K.CALIBRATION_BYTES,
    ]).join() ===
    slice(before.eeprom, [
      K.LEGACY_CALIBRATION_ADDRESS,
      K.LEGACY_CALIBRATION_ADDRESS + K.CALIBRATION_BYTES,
    ]).join()
  assert.ok(
    calSame || (legacyStart && (rescued || legacyIntact)),
    `${tag}: the calibration changed`,
  )
  if (!aliveBefore) {
    assert.ok(
      err instanceof IspError && err.chip === 'untouched',
      `${tag}: an unreachable chip must be refused`,
    )
    assert.deepEqual(
      [...c.flash],
      [...before.flash],
      `${tag}: unreachable chip touched`,
    )
    count('refused: no answer from the chip')
    continue
  }
  const aliveAfter =
    r.clockHz(c.lfuse) / 4 >= 1e6 / 6 &&
    c.hfuse & K.BOARD_HFUSE_RSTDISBL &&
    !(c.hfuse & K.BOARD_HFUSE_SPIEN)
  assert.ok(aliveAfter, `${tag}: ISP unreachable afterwards`)
  if (mode === 'keep' && op === 'flash')
    assert.deepEqual(
      [...c.eeprom],
      [...before.eeprom],
      `${tag}: keep changed the EEPROM`,
    )
  // the clock only over a verified bootloader (or a verified image without one)
  for (const [, at] of c.lfuseWrites)
    assert.ok(
      at.subarray(K.BOOT_START).every((b, i) => b === IMG[K.BOOT_START + i]),
      `${tag}: lfuse written before the bootloader verified`,
    )
  for (const [, at] of c.efuseWrites)
    assert.ok(
      at.subarray(K.BOOT_START).every((b, i) => b === IMG[K.BOOT_START + i]),
      `${tag}: efuse written before the bootloader verified`,
    )
  if (!err) {
    if (op === 'flash') {
      assert.deepEqual(
        [...c.flash],
        [...IMG],
        `${tag}: success over a wrong image`,
      )
      assert.equal(state, 'app', `${tag}: success but powers up ${state}`)
      assert.equal(
        c.efuse | 0xf0,
        K.BOARD_EFUSE,
        `${tag}: success with the brown-out fuse at 0x${c.efuse.toString(16)}`,
      )
      assert.equal(
        c.hfuse & K.BOARD_HFUSE_EESAVE,
        before.hfuse & K.BOARD_HFUSE_EESAVE,
        `${tag}: EESAVE not restored on success`,
      )
    }
    count(`ok: ${op}`)
    continue
  }
  assert.ok(
    err instanceof IspError,
    `${tag}: a failure must carry the chip state (${err})`,
  )
  const eesaveBack =
    (c.hfuse & K.BOARD_HFUSE_EESAVE) === (before.hfuse & K.BOARD_HFUSE_EESAVE)
  assert.ok(
    eesaveBack || /hfuse left at 0x[0-9a-f]+/.test(err.message),
    `${tag}: EESAVE left changed without a word`,
  )
  const said = err.chip
  if (said === 'untouched')
    assert.deepEqual(
      [...c.flash],
      [...before.flash],
      `${tag}: "untouched" but the flash changed`,
    )
  if (said === 'bootloader')
    assert.equal(
      state,
      'blue',
      `${tag}: says "powers up blue", the module would: ${state}`,
    )
  if (said === 'app')
    assert.equal(
      state,
      'app',
      `${tag}: says the new app runs, the module would: ${state}`,
    )
  if (said === 'needs-icsp')
    assert.notEqual(
      state,
      'app',
      `${tag}: says ICSP is needed but the app runs`,
    )
  count(`failed, said ${said}: ${state.split(':')[0]}`)
}
assert.ok(runs > 0, 'the fuzz ran 0 iterations')
console.log(`fuzz: seed ${seed}, ${runs} runs in ${seconds} s`)
for (const [k, v] of [...outcomes].sort((a, b) => b[1] - a[1]))
  console.log(`  ${String(v).padStart(6)}  ${k}`)
ok(`fuzz: ${runs} runs, every invariant held`)
console.log(`\n${passed} passed`)
