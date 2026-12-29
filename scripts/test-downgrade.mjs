/*
 * The flasher's reset warning (src/flasher/downgrade.ts): an image that does not keep the module's
 * EEPROM layout, or does not say which one it uses, resets patches, settings and bindings: Flash asks first.
 */
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { moduleLayout, resetOf, resetText } from '../src/flasher/downgrade.ts'
import { parseCatalog } from '../src/flasher/firmwareCatalog.ts'
import {
  EEPROM_MAGIC,
  MAGICS_LOADED_IN_PLACE,
} from '../src/utils/eepromLayout.gen.ts'

const MIGRATED = MAGICS_LOADED_IN_PLACE.filter((m) => m !== EEPROM_MAGIC)

let passed = 0
const ok = (name) => {
  passed++
  console.log(`ok - ${name}`)
}
const fw = (version, eepromMagic, dev = false) => ({
  id: `${version}-abcdef0`,
  version,
  label: `${version} (abcdef0)`,
  file: `cv2612-${version}-abcdef0.hex`,
  bytes: 1,
  autoEnter: true,
  dev,
  eepromMagic,
})
const V28 = fw('v2.8', 0x2616, true)
const V27 = fw('v2.7', 0x2616, true)
const V26 = fw('v2.6', 0x2615)
const V25 = fw('v2.5', 0x2615)
const CAT = [V28, V27, V26, V25]
const NOTHING_SEEN = { icsp: null, telemetry: null, lastFlash: null }
const seen = (o) => Object.assign({}, NOTHING_SEEN, o)

{
  const d = resetOf(
    V26.eepromMagic,
    { magic: 0x2616, seenAs: 'runs v2.7' },
    CAT,
  )
  assert.deepEqual(d, { kind: 'older', seenAs: 'runs v2.7' })
  const text = resetText(d)
  assert.match(text, /^The module runs v2\.7, a newer memory layout/)
  assert.match(text, /patches, settings and bindings go back to factory/)
  assert.match(text, /Calibration is kept\.$/)
  ok(
    'module on a newer layout than the image: warn, naming what the module runs',
  )
}
{
  for (const [img, magic] of [
    [V26, 0x2615],
    [V27, 0x2616],
    [V28, 0x2616],
  ]) {
    const d = resetOf(img.eepromMagic, { magic, seenAs: 'x' }, CAT)
    assert.deepEqual(d, { kind: 'none' }, `${img.version} over ${magic}`)
    assert.equal(resetText(d), null)
  }
  for (const old of MIGRATED)
    assert.deepEqual(resetOf(EEPROM_MAGIC, { magic: old, seenAs: 'x' }, CAT), {
      kind: 'none',
    })
  ok(
    'same layout (v2.6 over 0x2615, v2.7/v2.8 over 0x2616) or an upgrade the source migrates: no warning',
  )
}
{
  const d = resetOf(V26.eepromMagic, null, CAT)
  assert.deepEqual(d, { kind: 'unknown', since: 'v2.7' })
  assert.match(
    resetText(d),
    /^If the module runs v2\.7 or later, its patches, settings and bindings go back to factory with this firmware\. Calibration is kept\.$/,
  )
  assert.deepEqual(
    resetOf(V25.eepromMagic, null, [V25, V27, V26, V28]),
    { kind: 'unknown', since: 'v2.7' },
    'since = the oldest version on the newest layout, whatever the catalog order',
  )
  ok(
    'unknown module, image older than the newest layout: warn, from the first version on it',
  )
}
{
  for (const img of [V28, V27])
    assert.deepEqual(
      resetOf(img.eepromMagic, null, CAT),
      { kind: 'none' },
      img.version,
    )
  assert.deepEqual(resetOf(V26.eepromMagic, null, [V26, V25]), { kind: 'none' })
  ok('unknown module, image on the newest layout: no warning')
}
{
  for (const module of [
    null,
    { magic: 0x2616, seenAs: 'runs v2.7' },
    { magic: 0x2615, seenAs: 'runs v2.6' },
  ]) {
    const d = resetOf(null, module, CAT)
    assert.deepEqual(d, { kind: 'unknown-image' }, JSON.stringify(module))
    assert.equal(
      resetText(d),
      "This .hex does not say which memory layout its firmware uses: unless it is the module's, its patches, settings and bindings go back to factory. Calibration is kept.",
    )
  }
  ok(
    'an image that does not say its layout warns, whatever is known of the module',
  )
}
{
  assert.ok(
    MIGRATED.length >= 2 &&
      MAGICS_LOADED_IN_PLACE.includes(EEPROM_MAGIC) &&
      MIGRATED.every((m) => m < EEPROM_MAGIC),
    `the firmware source migrates older layouts: ${MAGICS_LOADED_IN_PLACE}`,
  )
  const seenAs = 'runs an old one'
  for (const old of MIGRATED)
    assert.deepEqual(
      resetOf(EEPROM_MAGIC, { magic: old, seenAs }, CAT),
      { kind: 'none' },
      `the migration from ${old} the firmware source declares keeps the memory`,
    )
  const unlisted = (m) => !MAGICS_LOADED_IN_PLACE.includes(m)
  const below = Math.min(...MIGRATED) - 1
  const gap = MIGRATED.map((m) => m + 1).find(unlisted)
  // layouts the editor has no migration for: below, between and above the declared ones
  for (const [image, module] of [
    [EEPROM_MAGIC, below],
    ...(gap ? [[EEPROM_MAGIC, gap]] : []),
    [EEPROM_MAGIC + 1, EEPROM_MAGIC],
    ...MIGRATED.map((m) => [EEPROM_MAGIC + 1, m]),
    ...MIGRATED.map((m) => [m, below]),
  ]) {
    const d = resetOf(image, { magic: module, seenAs }, CAT)
    assert.deepEqual(
      d,
      { kind: 'unmigrated', seenAs },
      `${image} over ${module}`,
    )
    assert.equal(
      resetText(d),
      'The module runs an old one, an older memory layout this firmware does not carry over: its patches, settings and bindings go back to factory. Calibration is kept.',
    )
  }
  ok(
    'module on an older layout: kept only across the migration the firmware declares, else warn',
  )
}
{
  const icsp = { magic: 0x2616, app: 'v2.7' }
  assert.deepEqual(
    moduleLayout(CAT, seen({ icsp, telemetry: 'v2.6', lastFlash: V25.label })),
    { magic: 0x2616, seenAs: 'runs v2.7 (read over ICSP)' },
    'Read module wins',
  )
  assert.deepEqual(
    moduleLayout(
      CAT,
      seen({
        icsp: { magic: 0xffff, app: null },
        telemetry: 'v2.7',
        lastFlash: V25.label,
      }),
    ),
    { magic: 0x2616, seenAs: 'runs v2.7' },
    'a magic no catalog image writes (blank EEPROM) says nothing: telemetry next',
  )
  assert.deepEqual(
    moduleLayout(CAT, seen({ telemetry: 'v9.9', lastFlash: V27.label })),
    {
      magic: 0x2616,
      seenAs: `was last flashed from this browser with ${V27.label}`,
    },
    'a version not in the catalog falls through to the last flash',
  )
  assert.equal(
    moduleLayout(CAT, seen({ lastFlash: 'my build.hex' })),
    null,
    'a flashed .hex file is not a known layout',
  )
  assert.equal(moduleLayout(CAT, seen()), null)
  ok(
    'module layout: Read module, then telemetry, then the last flash from this browser; anything unrecognised is unknown',
  )
}
{
  const catalog = parseCatalog(
    JSON.parse(
      readFileSync(
        new URL('../public/firmware/manifest.json', import.meta.url),
        'utf8',
      ),
    ),
  ).firmwares
  const magics = [...new Set(catalog.map((f) => f.eepromMagic))].sort(
    (a, b) => b - a,
  )
  assert.ok(
    magics.length >= 2,
    `the shipped catalog has ${magics.length} layout(s): nothing to downgrade across`,
  )
  const newest = catalog.filter((f) => f.eepromMagic === magics[0])
  const older = catalog.filter((f) => f.eepromMagic < magics[0])
  for (const img of older) {
    const d = resetOf(
      img.eepromMagic,
      { magic: magics[0], seenAs: `runs ${newest[0].version}` },
      catalog,
    )
    assert.equal(d.kind, 'older', `${img.id} over ${newest[0].version}`)
    assert.equal(
      resetOf(img.eepromMagic, null, catalog).kind,
      'unknown',
      img.id,
    )
  }
  for (const img of newest)
    assert.equal(resetOf(img.eepromMagic, null, catalog).kind, 'none', img.id)
  ok(
    `shipped catalog: ${older.length} images below layout 0x${magics[0].toString(16)} warn, ${newest.length} on it do not`,
  )
}
{
  const good = {
    bootloader: 'b.hex',
    uno: 'u.hex',
    firmwares: [V26],
  }
  assert.doesNotThrow(() => parseCatalog(good))
  for (const bad of [undefined, '0x2615', -1, 0x10000, 1.5]) {
    assert.throws(
      () =>
        parseCatalog({ ...good, firmwares: [{ ...V26, eepromMagic: bad }] }),
      /invalid catalog entry/,
      `eepromMagic ${bad}`,
    )
  }
  ok('the catalog refuses an entry without a 16-bit eepromMagic')
}

console.log(`\n${passed} passed`)
