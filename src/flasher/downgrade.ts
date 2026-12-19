// An image whose EEPROM magic is below the module's does not know its layout: at power-up it
// loads the factory patches, settings and bindings. Calibration has its own magic and stays.
import { type FirmwareEntry, versionKey } from './firmwareCatalog.ts'

// what the module's layout is known from, freshest first
export type ModuleSeen = {
  icsp: { magic: number; app: string | null } | null // Read module, this page
  telemetry: string | null // 'vX.Y' from the Monitor
  lastFlash: string | null // the label this browser last flashed
}

export type ModuleLayout = { magic: number; seenAs: string }

export type Downgrade =
  | { kind: 'none' }
  | { kind: 'older'; seenAs: string }
  | { kind: 'unknown'; since: string }

export function moduleLayout(
  catalog: readonly FirmwareEntry[],
  seen: ModuleSeen,
): ModuleLayout | null {
  const { icsp, telemetry, lastFlash } = seen
  if (icsp && catalog.some((f) => f.eepromMagic === icsp.magic))
    return {
      magic: icsp.magic,
      seenAs: `runs ${icsp.app ?? 'a firmware'} (read over ICSP)`,
    }
  const live = catalog.find((f) => f.version === telemetry)
  if (live) return { magic: live.eepromMagic, seenAs: `runs ${live.version}` }
  const last = catalog.find((f) => f.label === lastFlash)
  if (last)
    return {
      magic: last.eepromMagic,
      seenAs: `was last flashed from this browser with ${last.label}`,
    }
  return null
}

export function downgradeOf(
  image: FirmwareEntry,
  module: ModuleLayout | null,
  catalog: readonly FirmwareEntry[],
): Downgrade {
  if (module)
    return module.magic > image.eepromMagic
      ? { kind: 'older', seenAs: module.seenAs }
      : { kind: 'none' }
  const newest = Math.max(...catalog.map((f) => f.eepromMagic))
  if (image.eepromMagic >= newest) return { kind: 'none' }
  const first = catalog
    .filter((f) => f.eepromMagic === newest)
    .sort((a, b) => versionKey(a.version) - versionKey(b.version))[0]
  return { kind: 'unknown', since: first.version }
}

export function downgradeText(d: Downgrade): string | null {
  const lost = 'its patches, settings and bindings go back to factory'
  if (d.kind === 'older')
    return `The module ${d.seenAs}, a newer memory layout than this firmware's: ${lost}. Calibration is kept.`
  if (d.kind === 'unknown')
    return `If the module runs ${d.since} or later, ${lost} with this firmware. Calibration is kept.`
  return null
}
