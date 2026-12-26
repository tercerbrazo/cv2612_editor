// The firmware's version stamp, with the grammar the firmware exports (tools/version.py STAMP_BODY).
import { FW_STAMP_BODY, FW_STAMP_PREFIX } from './firmwareVersion.gen.ts'
import type { FwVersion } from './fwFeatures.ts'

// version: the release line, for every layout and feature decision; variant: '' or a test build's '-name'
export type FwStamp = { version: FwVersion; variant: string }

const escapeRe = (t: string) => t.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')

const fromMatch = (m: RegExpMatchArray): FwStamp => ({
  version: `v${Number(m[1])}.${Number(m[2])}` as FwVersion,
  variant: m[3],
})

export function findFwStamps(text: string): FwStamp[] {
  const re = new RegExp(`${escapeRe(FW_STAMP_PREFIX)}${FW_STAMP_BODY}\\0`, 'g')
  return [...text.matchAll(re)].map(fromMatch)
}

// the body alone, as the telemetry 'I' frame carries it ('2.8-scene-p8')
export function parseStampBody(text: string): FwStamp | null {
  const m = new RegExp(`^${FW_STAMP_BODY}$`).exec(text)
  return m ? fromMatch(m) : null
}

export const stampLabel = (s: FwStamp): string => s.version + s.variant
