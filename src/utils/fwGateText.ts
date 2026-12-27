import { type FwVersion, knows, PARAM_SINCE, type Since } from './fwFeatures.ts'
import { TARGET_FROM_TEXT, type Target } from './fwTarget.ts'

// what the target firmware lacks, said once over the editor: those controls stay editable and unsent
export const gateNoticeText = (
  target: Target,
  nextLabel: string | null,
  since: Record<string, Since> = PARAM_SINCE,
): string | null => {
  const lacking = Object.values(since).filter((s) => !knows(target.version, s))
  if (!lacking.length) return null
  const released = lacking.filter((s): s is FwVersion => s !== 'next')
  // the one firmware that has all of them
  const needs =
    released.length < lacking.length
      ? nextLabel
        ? `module firmware ${nextLabel}`
        : 'a firmware not released yet'
      : `module firmware ${released.find((v) => released.every((s) => knows(v, s)))} or newer`
  const n = lacking.length
  return `${n} control${n === 1 ? '' : 's'} marked ⚠ need ${needs}; the editor is set for ${target.version} (${TARGET_FROM_TEXT[target.from]}). Their changes stay in the editor and are not sent. Change it on the System page.`
}
