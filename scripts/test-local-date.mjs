// Dates shown to the user (backup file name, checklist report) are local, never UTC.
import assert from 'node:assert/strict'
import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'

process.env.TZ = 'America/Los_Angeles'
const { localDate, localDateTime } = await import('../src/utils/localDate.ts')

// 03:30 UTC on Jan 1 is still Dec 31 in Los Angeles
const nearMidnight = new Date(Date.UTC(2026, 0, 1, 3, 30))
assert.equal(
  localDate(nearMidnight),
  '2025-12-31',
  'the local calendar day, not the UTC one',
)
assert.equal(localDateTime(nearMidnight), '2025-12-31 19:30')

// toISOString is UTC: allowed only for machine records, never for a name or text the user reads
const MACHINE_RECORDS = [join('src', 'flasher', 'onModule.ts')]
const files = readdirSync('src', { recursive: true })
  .filter((f) => /\.tsx?$/.test(f))
  .map((f) => join('src', f))
assert.ok(files.length > 50, `read ${files.length} .ts/.tsx files`)
const iso = files.filter((f) => readFileSync(f, 'utf8').includes('toISOString'))
assert.deepEqual(
  iso,
  MACHINE_RECORDS,
  'a UTC date outside the machine records: use src/utils/localDate.ts',
)
console.log(
  `ok - local dates: day and time in the local zone; toISOString only in ${iso.length} machine record of ${files.length} files`,
)
