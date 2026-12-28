/*
 * Tests for the firmware catalog (src/flasher/firmwareCatalog.ts) against the
 * shipped public/firmware/ files: every listed image loads, no app overlaps
 * the bootloader, and the merge only ever adds the boot section.
 */
import assert from 'node:assert/strict'
import { readdirSync, readFileSync } from 'node:fs'
import {
  appOnly,
  bootloaderFromHex,
  flashedTarget,
  imageFromHex,
  nextBuild,
  parseCatalog,
  publicFirmwares,
  withBootloader,
} from '../src/flasher/firmwareCatalog.ts'
import {
  BOOT_STAMP_PREFIX,
  BOOT_START,
  BOOT_VERSION,
} from '../src/utils/bootProtocol.gen.ts'
import { FW_STAMP_PREFIX } from '../src/utils/firmwareVersion.gen.ts'
import { findFwStamps } from '../src/utils/fwStamp.ts'
import { STAMP_SCAN } from '../src/utils/ispFlasher.ts'

let passed = 0
const ok = (name) => {
  passed++
  console.log(`ok - ${name}`)
}
const dir = new URL('../public/firmware/', import.meta.url)
const pub = (f) => readFileSync(new URL(f, dir), 'utf8')
const hexLine = (addr, bytes) => {
  const b = [bytes.length, (addr >> 8) & 0xff, addr & 0xff, 0, ...bytes]
  const cks = (0x100 - (b.reduce((a, c) => a + c, 0) & 0xff)) & 0xff
  return `:${[...b, cks].map((x) => x.toString(16).padStart(2, '0')).join('')}`
}

const catalog = parseCatalog(JSON.parse(pub('manifest.json')))

// Read module scans STAMP_SCAN bytes: every shipped image and the variant fixture stamp inside them
{
  const fixture = new URL('./fixtures/variant-stamp.hex', import.meta.url)
  const images = [
    ...catalog.firmwares.map((f) => [f.file, pub(f.file)]),
    ['variant-stamp.hex', readFileSync(fixture, 'utf8')],
  ]
  for (const [name, hex] of images) {
    const head = imageFromHex(hex).mem.subarray(0, STAMP_SCAN)
    const text = new TextDecoder('latin1').decode(head)
    assert.equal(
      findFwStamps(text).length,
      1,
      `${name}: no stamp in the first ${STAMP_SCAN} B`,
    )
  }
  ok(
    `${images.length} images stamp within the ${STAMP_SCAN} B Read module scans`,
  )
}
const bootHex = pub(catalog.bootloader)

{
  const listed = new Set([
    catalog.bootloader,
    catalog.uno,
    'manifest.json',
    ...catalog.firmwares.map((f) => f.file),
  ])
  const onDisk = readdirSync(dir)
  assert.deepEqual(
    onDisk.filter((f) => !listed.has(f)),
    [],
    'files in public/firmware/ not in the catalog',
  )
  for (const f of catalog.firmwares) {
    const img = imageFromHex(pub(f.file))
    assert.equal(
      img.hasBootloader,
      false,
      `${f.id}: release hex carries a bootloader`,
    )
    assert.equal(img.appBytes, f.bytes, `${f.id}: manifest bytes != image`)
    assert.ok(img.appBytes <= BOOT_START)
  }
  ok(
    `catalog: ${catalog.firmwares.length} firmwares load, sizes match, none overlaps the bootloader`,
  )
}

{
  assert.throws(
    () => imageFromHex(bootHex),
    /bootloader only/,
    'bootloader alone is not a firmware',
  )
  assert.throws(() => imageFromHex(''), /no end-of-file record/)
  assert.throws(
    () => imageFromHex(':00000001FF'),
    /has no data/,
    'a valid .hex with no data records',
  )
  assert.throws(
    () => bootloaderFromHex([hexLine(0, [1]), bootHex].join('\n')),
    /outside the boot section/,
  )
  assert.throws(
    () => bootloaderFromHex(`${hexLine(0, [1])}\n:00000001FF`),
    /outside the boot section/,
  )
  assert.throws(
    () => imageFromHex('<!doctype html><html>404</html>'),
    /no end-of-file record/,
    'HTML fallback',
  )
  ok('imageFromHex refuses empty, HTML and bootloader-only files')
}

{
  const app = imageFromHex(pub(catalog.firmwares[0].file))
  const boot = bootloaderFromHex(bootHex)
  const merged = withBootloader(app, boot)
  assert.ok(merged.hasBootloader)
  assert.deepEqual(
    merged.mem.subarray(0, BOOT_START),
    app.mem.subarray(0, BOOT_START),
    'app part untouched',
  )
  assert.ok(
    merged.mem.subarray(BOOT_START).some((b) => b !== 0xff),
    'boot section filled',
  )
  const back = appOnly(merged, boot)
  assert.equal(back.hasBootloader, false)
  assert.ok(
    back.mem.subarray(BOOT_START).every((b) => b === 0xff),
    'appOnly blanks the boot section',
  )
  assert.deepEqual(
    withBootloader(merged, boot).mem,
    merged.mem,
    'an image carrying this bootloader is kept as it is',
  )
  const reaching = { ...app, mem: app.mem.slice() }
  reaching.mem[BOOT_START + 5] = 0x00
  assert.throws(() => withBootloader(reaching, boot), /not the MIDI bootloader/)
  assert.throws(() => appOnly(reaching, boot), /not the MIDI bootloader/)
  ok(
    'withBootloader adds only the boot section; appOnly removes it; an app reaching into it is refused',
  )
}

{
  assert.throws(() => parseCatalog({}), /invalid or empty/)
  assert.throws(
    () => parseCatalog({ bootloader: 'b', uno: 'u', firmwares: [] }),
    /invalid or empty/,
  )
  assert.throws(
    () => parseCatalog({ bootloader: 'b', uno: 'u', firmwares: [{ id: 'x' }] }),
    /invalid catalog entry/,
  )
  const entry = {
    id: 'v2.2-abc',
    file: 'f.hex',
    autoEnter: true,
    version: 'v2.2',
    eepromMagic: 0x2615,
  }
  assert.equal(
    parseCatalog({ bootloader: 'b', uno: 'u', firmwares: [entry] }).firmwares[0]
      .version,
    'v2.2',
  )
  for (const version of [undefined, '2.2', 'v2', 'dev'])
    assert.throws(
      () =>
        parseCatalog({
          bootloader: 'b',
          uno: 'u',
          firmwares: [{ ...entry, version }],
        }),
      /invalid catalog entry/,
    )
  assert.throws(
    () => parseCatalog({ bootloader: 'b', firmwares: [entry] }),
    /invalid or empty/,
    'a manifest without the Uno sketch',
  )
  const cat = (...firmwares) => ({ bootloader: 'b', uno: 'u', firmwares })
  assert.throws(
    () => parseCatalog(cat({ ...entry, next: 'yes' })),
    /invalid catalog entry/,
  )
  assert.throws(
    () => parseCatalog(cat({ ...entry, next: true }, { ...entry, next: true })),
    /more than one next build/,
  )
  const test = { ...entry, id: 'dev-abc', next: true }
  assert.equal(nextBuild(parseCatalog(cat(entry, test))), test)
  assert.equal(nextBuild(parseCatalog(cat(entry))), null)
  ok('parseCatalog rejects malformed manifests')
}

{
  const img = (stamp) => {
    const mem = new Uint8Array(BOOT_START + 1024).fill(0xff)
    if (stamp)
      mem.set(new TextEncoder().encode(`${FW_STAMP_PREFIX}${stamp}\0`), 100)
    return { mem, appBytes: BOOT_START, hasBootloader: false }
  }
  assert.equal(
    flashedTarget(img('2.8'), { version: 'v2.8', next: true }),
    'next',
  )
  assert.equal(flashedTarget(img('2.12'), { version: 'v2.8' }), 'v2.12')
  assert.equal(flashedTarget(img(), { version: 'v2.6' }), 'v2.6')
  assert.equal(flashedTarget(img(), null), null)
  ok(
    'a flash targets next for the test build, else its stamp, else the catalog',
  )
}

{
  const fw = (version, dev, extra = {}) => ({
    id: `${version}-abc1234`,
    version,
    dev,
    ...extra,
  })
  const ids = (list) => publicFirmwares(list).map((f) => f.version)
  const b10 = fw('v2.10', true)
  const b9 = fw('v2.9', true)
  const s3 = fw('v2.3', false)
  const s2 = fw('v2.2', false)
  assert.deepEqual(
    ids([b10, b9, s3, s2]),
    ['v2.3', 'v2.10'],
    'newest stable first, then the newest beta',
  )
  assert.deepEqual(
    ids([s3, b9, s2]),
    ['v2.3'],
    'a beta older than the stable is not offered',
  )
  assert.deepEqual(ids([b9, s3]), ['v2.3', 'v2.9'])
  assert.deepEqual(
    ids([b10, b9]),
    ['v2.10'],
    'no stable: the newest beta alone',
  )
  assert.deepEqual(ids([s3, s2]), ['v2.3'], 'no beta: the newest stable alone')
  assert.deepEqual(ids([]), [])
  const devBuild = { id: 'dev-abc1234', version: 'v2.11', dev: true }
  assert.deepEqual(
    ids([devBuild, b9, s3]),
    ['v2.3', 'v2.9'],
    'a dev-<sha> build is never public',
  )
  assert.deepEqual(
    ids([fw('v2.11', true, { next: true }), b9, s3]),
    ['v2.3', 'v2.9'],
    'the test build is never public',
  )
  const order = (...firmwares) => ({
    bootloader: 'b',
    uno: 'u',
    firmwares: firmwares.map((f) => ({
      label: f.id,
      file: 'f.hex',
      bytes: 1,
      autoEnter: true,
      eepromMagic: 0x2616,
      ...f,
    })),
  })
  assert.throws(() => parseCatalog(order(s2, s3)), /not newest first/)
  assert.doesNotThrow(() => parseCatalog(order(b9, b9, s3)))
  ok(
    'public page: the newest stable, then the newest beta if newer; releases only; the catalog is newest first',
  )
}

{
  // the bootloader the ISP route installs is the version protocol.h names, stamped once
  const boot = Buffer.from(bootloaderFromHex(bootHex).mem.subarray(BOOT_START))
  const stamp = Buffer.from(`${BOOT_STAMP_PREFIX}${BOOT_VERSION}\0`)
  const at = boot.indexOf(stamp)
  assert.ok(at > 0, `bootloader.hex lacks ${stamp.toString().slice(0, -1)}`)
  assert.equal(
    boot.indexOf(Buffer.from(BOOT_STAMP_PREFIX), at + 1),
    -1,
    'two bootloader stamps',
  )
  ok(`catalog: bootloader.hex is ${BOOT_STAMP_PREFIX}${BOOT_VERSION}`)
}

console.log(`\n${passed} passed`)
