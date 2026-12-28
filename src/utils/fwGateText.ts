import { type FwVersion, knows, PARAM_SINCE, type Since } from './fwFeatures.ts'
import { TARGET_FROM_TEXT, type Target } from './fwTarget.ts'
import { getParamMeta } from './paramsHelpers.ts'

// what the target firmware lacks, said once over the editor: those controls stay editable and unsent
// "A", "A and B", "A, B and C"
const listed = (names: string[]): string =>
  names.length < 2
    ? names.join('')
    : `${names.slice(0, -1).join(', ')} and ${names.at(-1)}`

// a control's name without the unit or tag in parentheses: "Spread (cents)" -> "Spread"
export const controlName = (id: string): string =>
  getParamMeta(id as Param).title.replace(/\s*\(.*\)$/, '')

// what the target firmware lacks, said once over the editor: those controls stay editable and unsent
export const gateNoticeText = (
  target: Target,
  nextLabel: string | null,
  since: Record<string, Since> = PARAM_SINCE,
  nameOf: (id: string) => string = controlName,
): string | null => {
  const lacking = Object.entries(since).filter(
    ([, s]) => !knows(target.version, s),
  )
  if (!lacking.length) return null
  const released = lacking
    .map(([, s]) => s)
    .filter((s): s is FwVersion => s !== 'next')
  // the one firmware that has all of them
  const needs =
    released.length < lacking.length
      ? nextLabel
        ? `module firmware ${nextLabel}`
        : 'a firmware not released yet'
      : `module firmware ${released.find((v) => released.every((s) => knows(v, s)))} or newer`
  const one = lacking.length === 1
  return `${listed(lacking.map(([id]) => nameOf(id)))} (marked ⚠) ${one ? 'needs' : 'need'} ${needs}; the editor is set for ${target.version}, ${TARGET_FROM_TEXT[target.from]}. ${one ? 'Its' : 'Their'} changes stay in the editor and are not sent. Change the firmware on the System page.`
}
