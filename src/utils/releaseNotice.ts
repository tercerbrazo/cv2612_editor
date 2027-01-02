import { type FwVersion, knows } from './fwFeatures.ts'
import type { Target } from './fwTarget.ts'

// the version this browser left or read in the module, when older than the newest stable.
// A pick, a default or an image without a version says nothing about what the module holds.
export const moduleBehind = (
  { from, unknown, version }: Target,
  latest: FwVersion,
): string | null =>
  (from === 'flash' || from === 'read') && !unknown && !knows(version, latest)
    ? version
    : null

export const releaseNoticeText = (has: string, latest: string) =>
  `Your module has firmware ${has}. Update it to ${latest} from the System page.`
