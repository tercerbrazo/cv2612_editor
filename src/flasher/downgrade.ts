// A firmware keeps the patches, settings and bindings stored under its own EEPROM magic or the one
// it migrates; under any other it loads the factory ones. Calibration has its own magic and stays.
import {
  EEPROM_MAGIC,
  MAGICS_LOADED_IN_PLACE,
} from '../utils/eepromLayout.gen.ts'
import { type FirmwareEntry, versionKey } from './firmwareCatalog.ts'

// what the module's layout is known from, freshest first
export type ModuleSeen = {
  icsp: { magic: number; app: string | null } | null // Read module, this page
  telemetry: string | null // 'vX.Y' from the Monitor
  lastFlash: string | null // the label this browser last flashed
}

export type ModuleLayout = { magic: number; seenAs: string }

export type Reset =
  | { kind: 'none' }
  | { kind: 'older'; seenAs: string }
  | { kind: 'unmigrated'; seenAs: string }
  | { kind: 'unknown'; since: string }
  | { kind: 'unknown-image' }

// the migrations the editor has the firmware's word for: its source's
const keeps = (imageMagic: number, moduleMagic: number): boolean =>
  moduleMagic === imageMagic ||
  (imageMagic === EEPROM_MAGIC && MAGICS_LOADED_IN_PLACE.includes(moduleMagic))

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

// imageMagic null: nothing says which layout the image uses, whatever the module runs
export function resetOf(
  imageMagic: number | null,
  module: ModuleLayout | null,
  catalog: readonly FirmwareEntry[],
): Reset {
  if (imageMagic === null) return { kind: 'unknown-image' }
  if (module) {
    if (keeps(imageMagic, module.magic)) return { kind: 'none' }
    return module.magic > imageMagic
      ? { kind: 'older', seenAs: module.seenAs }
      : { kind: 'unmigrated', seenAs: module.seenAs }
  }
  const newest = Math.max(...catalog.map((f) => f.eepromMagic))
  if (imageMagic >= newest) return { kind: 'none' }
  const first = catalog
    .filter((f) => f.eepromMagic === newest)
    .sort((a, b) => versionKey(a.version) - versionKey(b.version))[0]
  return { kind: 'unknown', since: first.version }
}

export function resetText(d: Reset): string | null {
  const lost = 'its patches, settings and bindings go back to factory'
  if (d.kind === 'older')
    return `The module ${d.seenAs}, a newer memory layout than this firmware's: ${lost}. Calibration is kept.`
  if (d.kind === 'unmigrated')
    return `The module ${d.seenAs}, an older memory layout this firmware does not carry over: ${lost}. Calibration is kept.`
  if (d.kind === 'unknown')
    return `If the module runs ${d.since} or later, ${lost} with this firmware. Calibration is kept.`
  if (d.kind === 'unknown-image')
    return `This .hex does not say which memory layout its firmware uses: unless it is the module's, ${lost}. Calibration is kept.`
  return null
}
