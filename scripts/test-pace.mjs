// src/utils/pace.ts in node: the page's own timers and Date.now until a test installs its clock
import assert from 'node:assert/strict'
import {
  paceAfter,
  paceEvery,
  paceNow,
  paceSleep,
  setPaceClock,
} from '../src/utils/pace.ts'

const failures = []
const check = (ok, what) => ok || failures.push(what)

// no clock installed: Date.now and setTimeout/setInterval
const before = Date.now()
const now = paceNow()
check(
  now >= before && now <= Date.now(),
  `paceNow ${now} is not Date.now (${before}..)`,
)
const t0 = Date.now()
await paceSleep(30)
check(Date.now() - t0 >= 25, `paceSleep(30) woke after ${Date.now() - t0} ms`)
let cancelled = 0
paceAfter(10, () => cancelled++)()
let ticks = 0
const stop = paceEvery(10, () => ticks++)
await paceSleep(80)
stop()
const atStop = ticks
await paceSleep(40)
check(cancelled === 0, `a cancelled paceAfter still ran ${cancelled}x`)
check(atStop >= 2, `paceEvery(10) ticked ${atStop}x in 80 ms`)
check(ticks === atStop, `paceEvery ticked ${ticks - atStop}x after its cancel`)

// an installed clock: time and timers are the test's, not the CPU's
const calls = []
let fake = 1000
setPaceClock({
  now: () => fake,
  after: (ms, fn) => {
    calls.push(['after', ms])
    fn()
    return () => {}
  },
  every: (ms) => {
    calls.push(['every', ms])
    return () => {}
  },
})
check(paceNow() === 1000, `paceNow ${paceNow()} with a clock at 1000`)
fake = 1500
check(paceNow() === 1500, `paceNow ${paceNow()} after the clock moved to 1500`)
await paceSleep(7)
paceEvery(9, () => {})
check(
  JSON.stringify(calls) ===
    JSON.stringify([
      ['after', 7],
      ['every', 9],
    ]),
  `the installed timers saw ${JSON.stringify(calls)}`,
)

assert.deepEqual(failures, [], failures.join('\n'))
console.log(
  `ok - pace: Date.now and the page's timers by default (paceEvery ${atStop} ticks in 80 ms, cancels hold); an installed clock takes time and timers`,
)
