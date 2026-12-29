/*
 * Tests for the in-editor bug report's wire format (src/utils/bugReport.ts).
 */
import assert from 'node:assert/strict'
import {
  BUG_FIELDS,
  BUG_FORM_NAME,
  BUG_HONEYPOT,
  bugReportBody,
  sendBugReport,
} from '../src/utils/bugReport.ts'

let n = 0
const ok = (name) => {
  n++
  console.log(`ok - ${name}`)
}

const report = {
  what: 'no sound & a hiss = bad',
  steps: 'load "Sine"\nplay C4',
  firmware: 'v2.3',
  editor: 'v2.9',
  contact: '',
}

{
  const sent = new URLSearchParams(bugReportBody(report))
  assert.deepEqual(
    [...sent.keys()],
    ['form-name', BUG_HONEYPOT, ...BUG_FIELDS],
    'the body carries the form name, an empty honeypot and every field, in that order',
  )
  assert.equal(sent.get('form-name'), BUG_FORM_NAME)
  assert.equal(
    sent.get(BUG_HONEYPOT),
    '',
    'the honeypot goes empty: Netlify drops a filled one as spam',
  )
  for (const f of BUG_FIELDS)
    assert.equal(
      sent.get(f),
      report[f],
      `${f} survives the encoding, &, = and newlines included`,
    )
  ok('body: form name, empty honeypot, every field round-trips')
}

const realFetch = globalThis.fetch
try {
  const calls = []
  globalThis.fetch = async (url, init) => {
    calls.push([url, init])
    return { ok: true, status: 200 }
  }
  await sendBugReport(report)
  assert.equal(calls.length, 1, 'one POST per report')
  const [url, init] = calls[0]
  assert.deepEqual(
    [url, init.method, init.headers['Content-Type'], init.body],
    ['/', 'POST', 'application/x-www-form-urlencoded', bugReportBody(report)],
    'Netlify Forms takes an urlencoded POST to the site root',
  )
  ok('send: one urlencoded POST to /')

  for (const status of [404, 500]) {
    globalThis.fetch = async () => ({ ok: false, status })
    await assert.rejects(
      sendBugReport(report),
      new RegExp(`answered ${status}`),
      `a ${status} must reach the dialog as an error, never read as sent`,
    )
  }
  globalThis.fetch = async () => {
    throw new TypeError('Failed to fetch')
  }
  await assert.rejects(
    sendBugReport(report),
    /Failed to fetch/,
    'offline: the error reaches the dialog',
  )
  ok('send: a 404, a 500 or no network is an error, not a silent success')
} finally {
  globalThis.fetch = realFetch
}

console.log(`\n${n} bug-report checks passed`)
