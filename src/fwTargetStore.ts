// The firmware the editor speaks to, live: what midi-io filters by and the controls are gated by.
import { proxy, useSnapshot } from 'valtio'
import { fwSeen } from './monitor/fwSeen.ts'
import { FW_VERSION_LATEST } from './utils/firmwareVersion.gen.ts'
import {
  type FwVersion,
  knows,
  PARAM_SINCE,
  type Since,
  type TargetVersion,
} from './utils/fwFeatures.ts'
import {
  parseSavedTarget,
  resolveTarget,
  type SavedTarget,
  TARGET_FROM_TEXT,
  type Target,
} from './utils/fwTarget.ts'
import {
  onSharedWrite,
  readItem,
  STORAGE_KEY,
  writeItem,
} from './utils/storage.ts'

if (!/^v\d+\.\d+$/.test(FW_VERSION_LATEST))
  throw new Error(`FW_VERSION_LATEST ${FW_VERSION_LATEST} is not vX.Y`)
const STABLE = FW_VERSION_LATEST as FwVersion

export const fwTargetUi = proxy({
  ...parseSavedTarget(readItem(STORAGE_KEY.fwTarget)),
  // CCs not sent because the target firmware does not know them
  dropped: 0,
})
onSharedWrite(STORAGE_KEY.fwTarget, (raw) =>
  Object.assign(fwTargetUi, parseSavedTarget(raw)),
)

export const currentTarget = (): Target =>
  resolveTarget(fwSeen.version, fwTargetUi.saved, STABLE)

export function useFwTarget(): Target {
  const seen = useSnapshot(fwSeen)
  const ui = useSnapshot(fwTargetUi)
  return resolveTarget(seen.version, ui.saved as SavedTarget | null, STABLE)
}

export function saveTarget(
  version: TargetVersion | null,
  from: SavedTarget['from'],
): void {
  const saved: SavedTarget = { v: 1, version, from }
  writeItem(STORAGE_KEY.fwTarget, JSON.stringify(saved))
  fwTargetUi.saved = saved
  fwTargetUi.problem = null
}

// a locked control's tooltip: what it does, then why it is not sent
export const gatedTitle = (what: string, locked: string | null): string =>
  locked ? `${what} ⚠ ${locked}` : what

// a control of `id` is live only if the target knows it; else it says which firmware does
export const useParamGate = (id: Param): string | null =>
  useSinceGate([PARAM_SINCE[id]])

// a control that sends several things is live only if the target knows all of them
export function useSinceGate(sinces: readonly Since[]): string | null {
  const target = useFwTarget()
  const unknown = sinces.filter((s) => !knows(target.version, s))
  // the newest of them: a release older than it would still lack something
  const since = unknown.find(
    (s) => s === 'next' || unknown.every((u) => u !== 'next' && knows(s, u)),
  )
  if (since === undefined) return null
  const needs =
    since === 'next'
      ? 'Needs a firmware not released yet'
      : `Needs module firmware ${since} or newer`
  return `${needs}; not sent while the editor is set for ${target.version}, ${TARGET_FROM_TEXT[target.from]}. Change it on the System page.`
}
