/*
 * Tests for the deferred reload on a new deploy (src/utils/appUpdate.ts).
 */
import assert from 'node:assert/strict'
import { holdReload, reloadWhenIdle } from '../src/utils/appUpdate.ts'

let n = 0
const ok = (name, fn) => {
  fn()
  n++
  console.log(`ok - ${name}`)
}

ok('idle: a new build reloads at once', () => {
  let r = 0
  reloadWhenIdle(() => r++)
  assert.equal(r, 1)
})

ok('flashing: the reload waits until the flash ends', () => {
  let r = 0
  const release = holdReload()
  reloadWhenIdle(() => r++)
  assert.equal(r, 0, 'reloaded in the middle of a flash')
  release()
  assert.equal(r, 1, 'never reloaded after the flash')
})

ok('two holds: the reload waits for both', () => {
  let r = 0
  const a = holdReload()
  const b = holdReload()
  reloadWhenIdle(() => r++)
  a()
  assert.equal(r, 0)
  b()
  assert.equal(r, 1)
})

ok('a deferred reload runs once, not again on the next flash', () => {
  let r = 0
  const a = holdReload()
  reloadWhenIdle(() => r++)
  a()
  assert.equal(r, 1)
  holdReload()()
  assert.equal(r, 1, 'a second flash ending reloaded again')
})

console.log(`\n${n} app-update checks passed`)
