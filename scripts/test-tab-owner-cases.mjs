/*
 * Tests for the one-tab-owns-the-editor guard (src/tab-owner.ts), against a fake Web Locks
 * that keeps the browser's rules: ifAvailable answers null when held, steal aborts the holder.
 */
import assert from 'node:assert/strict'

const abort = () => Object.assign(new Error('stolen'), { name: 'AbortError' })

class FakeLocks {
  holder = null
  request(_name, options, callback) {
    if (options.ifAvailable && this.holder)
      return Promise.resolve().then(() => callback(null))
    if (options.steal) this.holder?.fail(abort())
    return new Promise((resolve, reject) => {
      const me = { fail: reject }
      this.holder = me
      Promise.resolve()
        .then(() => callback({ name: _name }))
        .then(resolve, reject)
        .finally(() => {
          if (this.holder === me) this.holder = null
        })
    })
  }
  // another tab holds it until released
  holdElsewhere() {
    const me = { fail: () => undefined }
    this.holder = me
    return () => {
      if (this.holder === me) this.holder = null
    }
  }
}

const settle = () => new Promise((r) => setImmediate(r))
// the reclaim timers, fired by hand: none may run after its case ends
let timers = []
globalThis.setTimeout = (fn, ms) => timers.push([ms, fn])
let fresh = 0
const setup = (locks) => {
  const win = new EventTarget()
  const doc = new EventTarget()
  doc.visibilityState = 'visible'
  globalThis.window = win
  globalThis.document = doc
  Object.defineProperty(globalThis, 'navigator', {
    configurable: true,
    value: locks ? { locks } : {},
  })
  return import(`../src/tab-owner.ts?case=${fresh++}`).then((m) => ({
    m,
    win,
    doc,
  }))
}

let n = 0
const ok = async (name, fn) => {
  await fn()
  n++
  console.log(`ok - ${name}`)
}

await ok('no Web Locks: the tab edits, and says it has no guard', async () => {
  const warned = []
  const warn = console.warn
  console.warn = (m) => warned.push(m)
  try {
    const { m } = await setup(null)
    await m.claimEditor()
    assert.equal(m.ownsEditor(), true)
    assert.equal(warned.length, 1, 'no warning that the guard is missing')
  } finally {
    console.warn = warn
  }
})

await ok(
  'a free lock: the first tab owns it without adopting a save',
  async () => {
    const locks = new FakeLocks()
    const { m } = await setup(locks)
    let adopted = 0
    m.onTakeOver(() => adopted++)
    assert.equal(
      m.tabOwner.owns,
      null,
      'owner known before the browser answered',
    )
    await m.claimEditor()
    assert.equal(m.ownsEditor(), true)
    assert.equal(adopted, 0, 'the booting tab adopted a save it already loaded')
  },
)

await ok(
  'a held lock: retried at 500 and 1500 ms, taken (and the save adopted) once free and visible',
  async () => {
    const locks = new FakeLocks()
    const release = locks.holdElsewhere()
    const { m, win, doc } = await setup(locks)
    let adopted = 0
    m.onTakeOver(() => adopted++)
    timers = []
    await m.claimEditor()
    await settle()
    assert.equal(m.ownsEditor(), false)
    assert.equal(m.tabOwner.owns, false, 'not owning must read false, not null')
    assert.deepEqual(
      timers.map(([ms]) => ms),
      [500, 1500],
    )
    timers[0][1]()
    await settle()
    assert.equal(m.tabOwner.owns, false, 'took a lock another tab still holds')
    release()
    doc.visibilityState = 'hidden'
    doc.dispatchEvent(new Event('visibilitychange'))
    await settle()
    assert.equal(m.tabOwner.owns, false, 'a hidden tab claimed the editor')
    doc.visibilityState = 'visible'
    win.dispatchEvent(new Event('focus'))
    await settle()
    assert.equal(
      m.ownsEditor(),
      true,
      'back in the tab, the free editor was not taken',
    )
    assert.equal(adopted, 1, 'took over without adopting the last save')
  },
)

await ok(
  'takeOver steals the lock; stolen back, the tab stops owning without an error',
  async () => {
    const locks = new FakeLocks()
    locks.holdElsewhere()
    const { m } = await setup(locks)
    let adopted = 0
    m.onTakeOver(() => adopted++)
    const errors = []
    const error = console.error
    console.error = (...a) => errors.push(a)
    try {
      await m.claimEditor()
      await settle()
      assert.equal(m.tabOwner.owns, false)
      m.takeOver()
      await settle()
      assert.equal(m.ownsEditor(), true)
      assert.equal(adopted, 1)
      locks.request(
        'cv2612-editor-owner',
        { steal: true },
        () => new Promise(() => undefined),
      )
      await settle()
      assert.equal(
        m.tabOwner.owns,
        false,
        'still owns after another tab stole it',
      )
      assert.deepEqual(errors, [], 'an AbortError is a take-over, not an error')
    } finally {
      console.error = error
    }
  },
)

await ok(
  'a lock that fails otherwise: logged, and the tab does not own',
  async () => {
    const locks = {
      request: () => Promise.reject(new Error('SecurityError')),
    }
    const { m } = await setup(locks)
    const errors = []
    const error = console.error
    console.error = (...a) => errors.push(a)
    try {
      await m.claimEditor()
    } finally {
      console.error = error
    }
    assert.equal(m.tabOwner.owns, false)
    assert.equal(errors.length, 1, 'a lock failure went unreported')
  },
)

console.log(`\n${n} tab-owner checks passed`)
