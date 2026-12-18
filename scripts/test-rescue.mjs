// src/utils/rescue.ts: every save this editor cannot read is kept, never one in place of another.
import assert from 'node:assert/strict'

const saved = new Map()
let full = false
globalThis.localStorage = {
  getItem: (k) => (saved.has(k) ? saved.get(k) : null),
  setItem: (k, v) => {
    if (full)
      throw Object.assign(new Error('full'), { name: 'QuotaExceededError' })
    saved.set(k, String(v))
  },
  removeItem: (k) => saved.delete(k),
}
const { STORAGE_KEY } = await import('../src/utils/storage.ts')
const { keepUnreadable, dropUnreadable, rescue } = await import(
  '../src/utils/rescue.ts'
)

let n = 0
const ok = (name) => {
  n++
  console.log(`ok - ${name}`)
}

const v14 = JSON.stringify({ version: 14, patches: { a: 1 } })
const v18 = JSON.stringify({ version: 18, patches: { mine: 'MY WORK' } })

assert.equal(keepUnreadable(v14), true)
assert.equal(
  saved.get(STORAGE_KEY.lastStateUnreadable),
  v14,
  'the first kept byte for byte',
)
assert.deepEqual(rescue.saves, [v14])
ok('the first unreadable save is kept byte for byte')

assert.equal(keepUnreadable(v18), true)
assert.deepEqual(
  rescue.saves,
  [v14, v18],
  'a second unreadable save, with one already kept, was dropped: an older tab taking over erased the newer work',
)
assert.equal(
  saved.get(STORAGE_KEY.lastStateUnreadable),
  v14,
  'the first untouched',
)
ok('a second one joins it, the first untouched')

keepUnreadable(v18)
keepUnreadable(v14)
assert.deepEqual(rescue.saves, [v14, v18], 'one kept twice is kept once')
ok('a save already kept is not kept again')

full = true
assert.equal(
  keepUnreadable('{"version":19}'),
  false,
  'a save the browser would not store is reported as kept',
)
full = false
assert.deepEqual(rescue.saves, [v14, v18])
ok('a save the browser refuses to keep says so')

const v19 = JSON.stringify({ version: 19, patches: { later: 'LATER WORK' } })
assert.equal(keepUnreadable(v19), true)
assert.deepEqual(
  rescue.saves,
  [v14, v18, v19],
  'a third unreadable save took the place of the second',
)
ok('a third joins the other two')

dropUnreadable()
assert.deepEqual(rescue.saves, [])
assert.equal(saved.has(STORAGE_KEY.lastStateUnreadable), false)
assert.equal(saved.has(STORAGE_KEY.lastStateUnreadableMore), false)
ok('Dismiss drops them all')

saved.set(STORAGE_KEY.lastStateUnreadable, v14)
saved.set(STORAGE_KEY.lastStateUnreadableMore, "another build's list")
assert.equal(keepUnreadable(v18), true)
assert.deepEqual(
  rescue.saves,
  [v14, "another build's list", v18],
  'a later-saves entry this build cannot parse was dropped instead of kept as one more save',
)
dropUnreadable()
ok('a later-saves entry it cannot parse is kept as one more save')

console.log(`\n${n} rescue checks passed`)
