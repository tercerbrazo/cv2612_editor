/*
 * Tests for the editor's bug report link (src/utils/bugReport.ts) against the issue form it opens.
 */
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import {
  BUG_TEMPLATE,
  bugIssueUrl,
  EDITOR_REPO,
} from '../src/utils/bugReport.ts'

const versions = { firmware: 'v2.3', editor: 'v2.9' }
const url = new URL(bugIssueUrl(versions))
assert.equal(url.origin + url.pathname, `${EDITOR_REPO}/issues/new`)
assert.deepEqual(
  Object.fromEntries(url.searchParams),
  { template: BUG_TEMPLATE, ...versions },
  'the address names the issue form and carries both versions',
)

const form = readFileSync(
  new URL(`../.github/ISSUE_TEMPLATE/${BUG_TEMPLATE}`, import.meta.url),
  'utf8',
)
const ids = [...form.matchAll(/^ {4}id: (\S+)$/gm)].map((m) => m[1])
for (const id of Object.keys(versions))
  assert.ok(
    ids.includes(id),
    `${BUG_TEMPLATE} has no field ${id}: GitHub would leave it empty`,
  )
console.log(
  `ok - bug report: ${BUG_TEMPLATE} opens with the firmware and editor versions filled in`,
)
