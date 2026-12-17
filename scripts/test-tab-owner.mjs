// src/tab-owner.ts against a Web Locks fake: every claim trigger at once still leaves one owner.
import assert from 'node:assert/strict'

// one lock name, the Web Locks rules this module relies on: the grant is decided in request order and
// the callback runs later, as in a browser; ifAvailable answers null when held, steal aborts the holder
const later = () => new Promise((r) => setTimeout(r, 0))
const makeLocks = () => {
  let holder = null
  return {
    held: () => holder?.tab ?? null,
    request(tab, name, options, cb) {
      if (options.steal) {
        holder?.abort()
        holder = null
      } else if (holder) return later().then(() => cb(null))
      return new Promise((resolve, reject) => {
        holder = {
          tab,
          abort: () =>
            reject(Object.assign(new Error('stolen'), { name: 'AbortError' })),
        }
        later()
          .then(() => cb({ name }))
          .then(resolve, reject)
      })
    },
    release(tab) {
      if (holder?.tab === tab) holder = null
    },
  }
}
const locks = makeLocks()
let requests = 0
const listeners = { window: new Map(), document: new Map() }
const on = (where) => (type, fn) =>
  listeners[where].set(type, [...(listeners[where].get(type) ?? []), fn])
const fire = (where, type) => {
  for (const fn of listeners[where].get(type) ?? []) fn()
}
globalThis.window = { addEventListener: on('window') }
globalThis.document = {
  addEventListener: on('document'),
  visibilityState: 'visible',
}
Object.defineProperty(globalThis, 'navigator', {
  configurable: true,
  value: {
    locks: {
      request: (name, options, cb) => {
        requests++
        return locks.request('me', name, options, cb)
      },
    },
  },
})
const flush = () => new Promise((r) => setTimeout(r, 5))

const { tabOwner, claimEditor, onTakeOver, takeOver } = await import(
  '../src/tab-owner.ts'
)
let adopted = 0
onTakeOver(() => {
  adopted++
})

let n = 0
const ok = (name) => {
  n++
  console.log(`ok - ${name}`)
}

// another tab owns it at boot
void locks.request('other', 'x', {}, () => new Promise(() => undefined))
await claimEditor()
assert.equal(tabOwner.owns, false, 'fixture: the other tab owns it')
ok('a second tab boots read-only')

// the owner closes; the user comes back: focus and visibilitychange land together
locks.release('other')
const before = requests
fire('window', 'focus')
fire('document', 'visibilitychange')
fire('window', 'focus')
await flush()
await flush()
assert.equal(locks.held(), 'me', 'fixture: this tab holds the lock')
assert.equal(
  tabOwner.owns,
  true,
  'three claims at once: the later ones must not turn the tab holding the lock read-only',
)
assert.equal(adopted, 1, 'the saved state is adopted once')
assert.equal(
  requests - before,
  1,
  'three triggers in one burst make one lock request',
)
ok('focus + visibilitychange together: one claim, the tab owns the editor')

// a take-over from the tab already holding it changes nothing
takeOver()
await flush()
assert.equal(tabOwner.owns, true, 'Use this tab in the owning tab keeps it')
assert.equal(adopted, 1, 'and adopts nothing')
ok('Use this tab in the owning tab is a no-op')

// stolen by another tab, then free again: the next focus claims it
void locks
  .request('other', 'x', { steal: true }, () => new Promise(() => undefined))
  .catch(() => undefined)
await flush()
assert.equal(tabOwner.owns, false, 'stolen: read-only')
locks.release('other')
fire('document', 'visibilitychange')
fire('window', 'focus')
await flush()
await flush()
assert.equal(tabOwner.owns, true, 'claimed again after the steal')
ok('after a steal and a release, the claims settle on owner')

// back in a read-only tab, Use this tab while its focus claims are still out: a "taken" answered
// after the steal is this tab's own lock and must not turn it read-only again
void locks
  .request('other', 'x', { steal: true }, () => new Promise(() => undefined))
  .catch(() => undefined)
await flush()
assert.equal(tabOwner.owns, false, 'fixture: stolen again')
fire('window', 'focus')
fire('document', 'visibilitychange')
takeOver()
await flush()
await flush()
assert.equal(locks.held(), 'me', 'fixture: the steal took the lock')
assert.equal(
  tabOwner.owns,
  true,
  'a claim answered after Use this tab turned the tab holding the lock read-only',
)
ok('Use this tab with focus claims in flight: the tab owns the editor')

console.log(`ok - tab-owner: ${n} checks`)
