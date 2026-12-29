// Which firmware the editor speaks to: the module has no MIDI out, so this is the best evidence at hand.
import {
  FW_FIRST,
  isUnreleasedTarget,
  type TargetVersion,
} from './fwFeatures.ts'

const VERSION_RE = /^v\d+\.\d+$/
export const isTargetVersion = (v: unknown): v is TargetVersion =>
  isUnreleasedTarget(v) || (typeof v === 'string' && VERSION_RE.test(v))

// kept in this browser; version null: an image without a version stamp
export type SavedTarget = {
  v: 1
  version: TargetVersion | null
  from: 'flash' | 'read' | 'pick'
}

export type Target = {
  version: TargetVersion
  from: 'telemetry' | SavedTarget['from'] | 'stable'
  unknown: boolean // the evidence had no version: taken as the first release
}

// telemetry seen this session > the newest saved evidence > the latest stable release
export function resolveTarget(
  telemetry: string | null,
  saved: SavedTarget | null,
  stable: TargetVersion,
): Target {
  // an unreleased build reports the last release's number: picking or flashing it has to outrank that
  if (saved && isUnreleasedTarget(saved.version))
    return { version: saved.version, from: saved.from, unknown: false }
  if (typeof telemetry === 'string' && VERSION_RE.test(telemetry))
    return {
      version: telemetry as TargetVersion,
      from: 'telemetry',
      unknown: false,
    }
  if (saved)
    return {
      version: saved.version ?? FW_FIRST,
      from: saved.from,
      unknown: saved.version === null,
    }
  return { version: stable, from: 'stable', unknown: false }
}

// null raw = nothing saved; anything unreadable counts as nothing saved, and says so
export function parseSavedTarget(raw: string | null): {
  saved: SavedTarget | null
  problem: string | null
} {
  if (raw === null) return { saved: null, problem: null }
  try {
    const r = JSON.parse(raw)
    if (
      r?.v === 1 &&
      (r.version === null || isTargetVersion(r.version)) &&
      (r.from === 'flash' || r.from === 'read' || r.from === 'pick')
    )
      return { saved: r as SavedTarget, problem: null }
  } catch {
    // reported below
  }
  return {
    saved: null,
    problem: 'the saved module firmware is unreadable: using the latest stable',
  }
}

export const TARGET_FROM_TEXT: Record<Target['from'], string> = {
  telemetry: 'reported by the module (Monitor)',
  flash: 'last flashed from this browser',
  read: 'read from the module over ICSP',
  pick: 'your choice',
  stable: 'latest stable release (nothing flashed or picked here)',
}
