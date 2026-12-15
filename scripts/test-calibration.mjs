/*
 * Tests for the rest-calibration pre-check helpers ("Rest calibration").
 * Run with: node scripts/test-calibration.mjs
 * (Node >= 22.18 strips the TS types of the imported module natively.)
 */
import assert from 'node:assert/strict'
import {
  CAPTURE_RESTS_VALUE,
  evalPrecheck,
  pitchRestCheck,
  REST_MATCH_TOL,
  REST_SETTLE_MS,
  rawAtCapture,
  STABILITY_MIN_SAMPLES,
  STABILITY_PP_MAX,
  STABILITY_WINDOW_MS,
} from '../src/monitor-calibration.ts'

let passed = 0
const check = (name, fn) => {
  fn()
  passed++
  console.log(`ok - ${name}`)
}

// synthetic sample builder: n samples ending at t=now, evenly spaced inside
// the stability window, all jacks disconnected and everything quiet
const NOW = 100000
const restSamples = (n, over = {}) =>
  Array.from({ length: n }, (_, i) => ({
    rt: NOW - ((n - 1 - i) * STABILITY_WINDOW_MS) / Math.max(1, n),
    pitchRaw: 62,
    x: 128,
    y: 128,
    z: 128,
    xConn: false,
    yConn: false,
    zConn: false,
    ...(typeof over === 'function' ? over(i) : over),
  }))

// --- protocol constant -------------------------------------------------------
check('protocol: capture-all-rests is SET_CALIBRATION_STEP value 9', () => {
  assert.equal(CAPTURE_RESTS_VALUE, 9)
})

// --- evalPrecheck ------------------------------------------------------------
check('precheck: all green with quiet signals and no jacks', () => {
  const r = evalPrecheck(restSamples(20), NOW)
  assert.equal(r.hasData, true)
  assert.equal(r.enough, true)
  assert.equal(r.jacksOk, true)
  assert.equal(r.pitchStable, true)
  assert.equal(r.xStable && r.yStable && r.zStable, true)
  assert.equal(r.ready, true)
  assert.deepEqual(r.pp, { pitch: 0, x: 0, y: 0, z: 0 })
  assert.equal(r.latest.pitchRaw, 62)
})

check('precheck: no data at all', () => {
  const r = evalPrecheck([], NOW)
  assert.equal(r.hasData, false)
  assert.equal(r.ready, false)
  assert.equal(r.pp, null)
  assert.equal(r.latest, null)
})

check('precheck: samples older than the window are ignored', () => {
  const stale = restSamples(20).map((s) => ({
    ...s,
    rt: s.rt - STABILITY_WINDOW_MS - 5000,
  }))
  const r = evalPrecheck(stale, NOW)
  assert.equal(r.hasData, false)
  assert.equal(r.ready, false)
})

check(
  'precheck: a connected jack drops the ready aggregate but NOT quiet',
  () => {
    const samples = restSamples(20, (i) => ({ yConn: i === 19 }))
    const r = evalPrecheck(samples, NOW)
    assert.equal(r.jacksOk, false)
    assert.equal(r.ready, false) // display aggregate reflects the jack
    // quiet is the capture gate: it must stay independent of jack detection,
    // or an uncalibrated module (phantom jacks) could never be calibrated
    assert.equal(r.quiet, true)
    assert.equal(r.pitchStable, true)
  },
)

check(
  'precheck: jack bit on an OLD sample does not block (already unplugged)',
  () => {
    const samples = restSamples(20, (i) => ({ xConn: i === 0 }))
    const r = evalPrecheck(samples, NOW)
    assert.equal(r.jacksOk, true)
  },
)

check('precheck: pitch drift beyond pp max is not stable', () => {
  const samples = restSamples(20, (i) => ({
    pitchRaw: 62 + (i % 2 === 0 ? STABILITY_PP_MAX + 1 : 0),
  }))
  const r = evalPrecheck(samples, NOW)
  assert.equal(r.pitchStable, false)
  assert.equal(r.ready, false)
  assert.equal(r.pp.pitch, STABILITY_PP_MAX + 1)
})

check('precheck: pp exactly at the max still counts as stable', () => {
  const samples = restSamples(20, (i) => ({
    z: 128 + (i % 2 === 0 ? STABILITY_PP_MAX : 0),
  }))
  const r = evalPrecheck(samples, NOW)
  assert.equal(r.zStable, true)
  assert.equal(r.ready, true)
})

check('precheck: one restless mod input blocks readiness', () => {
  const samples = restSamples(20, (i) => ({ x: 128 + (i % 5) * 3 }))
  const r = evalPrecheck(samples, NOW)
  assert.equal(r.xStable, false)
  assert.equal(r.yStable && r.zStable, true)
  assert.equal(r.ready, false)
})

check('precheck: too few samples cannot claim stability', () => {
  const r = evalPrecheck(restSamples(STABILITY_MIN_SAMPLES - 1), NOW)
  assert.equal(r.hasData, true)
  assert.equal(r.enough, false)
  assert.equal(r.pitchStable, false)
  assert.equal(r.ready, false)
})

// --- pitchRestCheck ----------------------------------------------------------
// firmware pitch_rest = 64-read average of the same ADC pitchRaw reports
const SENT = 50000
const after = (ms, rest, raw = 512) => ({
  rt: SENT + ms,
  pitchRaw: raw,
  pitchRest: rest,
})

check(
  'pitchRestCheck: rest equal to the input at capture is a match, even if it did not move',
  () => {
    const r = pitchRestCheck(SENT, 512, [after(REST_SETTLE_MS + 10, 513)])
    assert.equal(r.kind, 'match')
    assert.deepEqual([r.rest, r.raw], [513, 512])
  },
)

check('pitchRestCheck: rest far from the input is a mismatch', () => {
  const r = pitchRestCheck(SENT, 512, [
    after(REST_SETTLE_MS + 10, 512 + REST_MATCH_TOL + 1),
  ])
  assert.equal(r.kind, 'mismatch')
})

check('pitchRestCheck: the tolerance edge still matches', () => {
  assert.equal(
    pitchRestCheck(SENT, 512, [after(REST_SETTLE_MS, 512 - REST_MATCH_TOL)])
      .kind,
    'match',
  )
})

check(
  'pitchRestCheck: frames before the next keyframe are not read as the result',
  () => {
    assert.equal(
      pitchRestCheck(SENT, 512, [after(REST_SETTLE_MS - 1, 900)]).kind,
      'waiting',
    )
    assert.equal(pitchRestCheck(SENT, 512, []).kind, 'waiting')
  },
)

check(
  'pitchRestCheck: firmware without pitchRest is unverifiable, never a fail',
  () => {
    assert.equal(
      pitchRestCheck(SENT, 512, [after(REST_SETTLE_MS + 10, null)]).kind,
      'unverifiable',
    )
  },
)

check(
  'pitchRestCheck: text lines without the field do not hide a later keyframe',
  () => {
    const text = { rt: SENT + REST_SETTLE_MS + 500, pitchRaw: 512 }
    assert.equal(
      pitchRestCheck(SENT, 512, [after(REST_SETTLE_MS + 10, 512), text]).kind,
      'match',
    )
    assert.equal(pitchRestCheck(SENT, 512, [text]).kind, 'unverifiable')
  },
)

check('pitchRestCheck: no input reading at capture is unverifiable', () => {
  assert.equal(
    pitchRestCheck(SENT, null, [after(REST_SETTLE_MS + 10, 512)]).kind,
    'unverifiable',
  )
})

check('pitchRestCheck: the latest settled keyframe wins', () => {
  const r = pitchRestCheck(SENT, 512, [
    after(REST_SETTLE_MS + 10, 900),
    after(REST_SETTLE_MS + 1010, 511),
  ])
  assert.equal(r.kind, 'match')
})

check('rawAtCapture: median of the inputs read just before the capture', () => {
  const s = [500, 511, 512, 513, 900].map((v, i) => ({
    rt: SENT - 400 + i * 50,
    pitchRaw: v,
  }))
  assert.equal(rawAtCapture(s, SENT), 512)
  assert.equal(rawAtCapture([{ rt: SENT + 5, pitchRaw: 1 }], SENT), null)
  assert.equal(rawAtCapture([], SENT), null)
})

console.log(`\n${passed} checks passed`)
