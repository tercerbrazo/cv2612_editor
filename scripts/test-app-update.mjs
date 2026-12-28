/*
 * Tests for the deferred reload on a new deploy (src/utils/appUpdate.ts).
 */
import assert from 'node:assert/strict'
import {
  checkForUpdates,
  holdReload,
  reloadWhenIdle,
  UPDATE_CHECK_MS,
} from '../src/utils/appUpdate.ts'

const IDLE = { outBusy: () => false, whenIdle: async () => undefined }
let n = 0
const ok = (name, fn) => {
  fn()
  n++
  console.log(`ok - ${name}`)
}

ok('idle: a new build reloads at once', () => {
  let r = 0
  reloadWhenIdle(() => r++, IDLE)
  assert.equal(r, 1)
})

ok('flashing: the reload waits until the flash ends', () => {
  let r = 0
  const release = holdReload()
  reloadWhenIdle(() => r++, IDLE)
  assert.equal(r, 0, 'reloaded in the middle of a flash')
  release()
  assert.equal(r, 1, 'never reloaded after the flash')
})

ok('two holds: the reload waits for both', () => {
  let r = 0
  const a = holdReload()
  const b = holdReload()
  reloadWhenIdle(() => r++, IDLE)
  a()
  assert.equal(r, 0)
  b()
  assert.equal(r, 1)
})

ok('a deferred reload runs once, not again on the next flash', () => {
  let r = 0
  const a = holdReload()
  reloadWhenIdle(() => r++, IDLE)
  a()
  assert.equal(r, 1)
  holdReload()()
  assert.equal(r, 1, 'a second flash ending reloaded again')
})

// a queue that drains when told to: what MidiIO's outBusy/whenIdle report mid-SYNC
const queue = () => {
  let busy = true
  let drained = () => undefined
  const idle = new Promise((r) => {
    drained = r
  })
  return {
    outBusy: () => busy,
    whenIdle: () => idle,
    drain: () => {
      busy = false
      drained()
    },
  }
}
const tick = () => new Promise((r) => setTimeout(r, 0))

{
  let r = 0
  const q = queue()
  reloadWhenIdle(() => r++, q)
  await tick()
  assert.equal(
    r,
    0,
    'a new build reloaded mid-SYNC, while MIDI Out still had messages queued',
  )
  q.drain()
  await tick()
  assert.equal(r, 1, 'never reloaded once the queue drained')
  n++
  console.log('ok - MIDI Out busy: the reload waits until the queue drains')
}

{
  let r = 0
  const q = queue()
  const release = holdReload()
  reloadWhenIdle(() => r++, q)
  q.drain()
  await tick()
  assert.equal(r, 0, 'the queue drained mid-flash: still no reload')
  release()
  assert.equal(r, 1, 'reloads once both are done')
  n++
  console.log('ok - busy and flashing: the reload waits for both')
}

{
  // an open tab asks for a new deploy every hour; not while one installs, not offline
  const ticks = []
  let updates = 0
  let installing = null
  let online = true
  const reg = {
    get installing() {
      return installing
    },
    update: () => {
      updates++
      return Promise.resolve()
    },
  }
  checkForUpdates(
    reg,
    () => online,
    (f, ms) => ticks.push([f, ms]),
  )
  assert.deepEqual(
    ticks.map(([, ms]) => ms),
    [UPDATE_CHECK_MS],
    'one timer, every UPDATE_CHECK_MS',
  )
  assert.equal(UPDATE_CHECK_MS, 3600000, 'the check runs hourly')
  assert.equal(
    updates,
    1,
    'on load: the tab asks for a new deploy at once (a hard reload skips the worker)',
  )
  const tickOnce = ticks[0][0]
  tickOnce()
  assert.equal(updates, 2, 'an hour on: it asks again')
  installing = {}
  tickOnce()
  assert.equal(updates, 2, 'a worker already installing: no second update')
  installing = null
  online = false
  tickOnce()
  assert.equal(updates, 2, 'offline: no update request')
  online = true
  reg.update = () => {
    updates++
    return Promise.reject(new Error('network'))
  }
  tickOnce()
  await tick()
  assert.equal(
    updates,
    3,
    'a failed check is swallowed and the next hour tries again',
  )
  n++
  console.log(
    'ok - hourly update check: skips while installing or offline, survives a failed check',
  )
}

console.log(`\n${n} app-update checks passed`)
