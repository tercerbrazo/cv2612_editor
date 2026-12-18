// src/utils/storage.ts: the empty MIDI output is never saved, and no other src file spells a storage key.
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { readdirSync, readFileSync, statSync } from 'node:fs'
import { join, relative } from 'node:path'

const saved = new Map()
globalThis.localStorage = {
  getItem: (k) => (saved.has(k) ? saved.get(k) : null),
  setItem: (k, v) => saved.set(k, String(v)),
  removeItem: (k) => saved.delete(k),
}
const usbPort = (id) => ({ id, name: id, state: 'connected', send() {} })
const midiOutputs = new Map([
  ['usb-2', usbPort('usb-2')],
  ['usb-1', usbPort('usb-1')],
])
const access = { outputs: midiOutputs, inputs: new Map() }
Object.defineProperty(globalThis, 'navigator', {
  configurable: true,
  value: { requestMIDIAccess: async () => access },
})

const { default: MidiIO } = await import('../src/midi-io.ts')
await new Promise((r) => setTimeout(r, 20))
const {
  STORAGE_KEY,
  panelOpenKey,
  isOwnerKey,
  readItem,
  writeItem,
  removeItem,
  storageUi,
} = await import('../src/utils/storage.ts')
const { tabOwner } = await import('../src/tab-owner.ts')

let n = 0
const ok = (name, fn) => {
  fn()
  n++
  console.log(`ok - ${name}`)
}

ok('picking an output saves it', () => {
  MidiIO.chooseMidiOut('usb-1')
  assert.equal(saved.get(STORAGE_KEY.midiOutId), 'usb-1')
  assert.equal(MidiIO.getMidiOutId(), 'usb-1')
})

ok('a briefly absent device keeps the saved output', () => {
  midiOutputs.delete('usb-1')
  access.onstatechange()
  assert.equal(MidiIO.getMidiOutId(), '', 'the selection itself is cleared')
  assert.equal(
    saved.get(STORAGE_KEY.midiOutId),
    'usb-1',
    'a briefly absent device erased the saved output',
  )
})

ok('a device back is selected again, in the same event that lists it', () => {
  const atEvent = []
  const off = MidiIO.sub('midiStateChanged', ({ outputs }) =>
    atEvent.push([outputs.map((o) => o.id).join(), MidiIO.getMidiOutId()]),
  )
  atEvent.length = 0
  midiOutputs.set('usb-1', usbPort('usb-1'))
  access.onstatechange()
  off()
  assert.deepEqual(
    atEvent,
    [['usb-2,usb-1', 'usb-1']],
    'a view saw the device back while the selection still said none: Live let go of it and took it again',
  )
})

ok('Not Connected is a pick too: saved, and kept across a reload', () => {
  MidiIO.chooseMidiOut('')
  assert.equal(MidiIO.getMidiOutId(), '')
  assert.equal(
    saved.get(STORAGE_KEY.midiOutId),
    '',
    'Not Connected was not saved: a reload picks the old device again',
  )
  midiOutputs.delete('usb-1')
  access.onstatechange()
  midiOutputs.set('usb-1', usbPort('usb-1'))
  access.onstatechange()
  assert.equal(
    MidiIO.getMidiOutId(),
    '',
    'a replug does not undo Not Connected',
  )
})

const OWNER_KEYS = ['lastState', 'onModule', 'live', 'lastCell']
ok(`the editor's work is owner-only: ${OWNER_KEYS.join(', ')}`, () => {
  assert.deepEqual(
    Object.entries(STORAGE_KEY)
      .filter(([, name]) => isOwnerKey(name))
      .map(([k]) => k),
    OWNER_KEYS,
  )
  assert.equal(isOwnerKey(panelOpenKey('bank')), false, 'a fold is per user')
})

for (const owns of [null, false]) {
  ok(
    `a tab with owns=${owns} writes and removes none of the owner's keys, still the shared ones`,
    () => {
      tabOwner.owns = owns
      saved.clear()
      for (const k of OWNER_KEYS) {
        assert.equal(
          writeItem(STORAGE_KEY[k], 'x'),
          false,
          `${k} write refused`,
        )
        saved.set(STORAGE_KEY[k], 'kept')
        assert.equal(removeItem(STORAGE_KEY[k]), false, `${k} remove refused`)
        assert.equal(saved.get(STORAGE_KEY[k]), 'kept', `${k} untouched`)
      }
      assert.equal(writeItem(STORAGE_KEY.speedPreset, 'fast'), true)
      assert.equal(writeItem(panelOpenKey('bank'), '1'), true)
      assert.equal(saved.get(STORAGE_KEY.speedPreset), 'fast')
    },
  )
}

ok('the owning tab writes them', () => {
  tabOwner.owns = true
  for (const k of OWNER_KEYS) {
    assert.equal(writeItem(STORAGE_KEY[k], 'v'), true)
    assert.equal(saved.get(STORAGE_KEY[k]), 'v')
    assert.equal(removeItem(STORAGE_KEY[k]), true)
    assert.equal(saved.has(STORAGE_KEY[k]), false, `${k} removed`)
  }
})

ok(
  'a full storage: the write says false and the failure is reported, then cleared',
  () => {
    tabOwner.owns = true
    const real = globalThis.localStorage.setItem
    const quota = Object.assign(new Error('exceeded the quota'), {
      name: 'QuotaExceededError',
    })
    globalThis.localStorage.setItem = () => {
      throw quota
    }
    let ok = true
    assert.doesNotThrow(() => {
      ok = writeItem(STORAGE_KEY.lastState, '{"big":1}')
    }, 'a full storage threw out of writeItem: the valtio subscriber dies, nothing says why')
    assert.equal(ok, false, 'a refused write reported as saved')
    assert.match(
      storageUi.failed[STORAGE_KEY.lastState] ?? '',
      /QuotaExceededError/,
      'the failure is not reported to the user',
    )
    globalThis.localStorage.setItem = real
    assert.equal(writeItem(STORAGE_KEY.lastState, '{}'), true)
    assert.deepEqual(storageUi.failed, {}, 'a write that succeeds clears it')
  },
)

ok('blocked storage: reads and removes report too, never throw', () => {
  const { getItem, removeItem: rm } = globalThis.localStorage
  const denied = Object.assign(new Error('denied'), { name: 'SecurityError' })
  globalThis.localStorage.getItem = () => {
    throw denied
  }
  globalThis.localStorage.removeItem = () => {
    throw denied
  }
  assert.equal(readItem(STORAGE_KEY.speedPreset), null)
  assert.equal(removeItem(STORAGE_KEY.speedPreset), false)
  assert.match(storageUi.failed[STORAGE_KEY.speedPreset] ?? '', /SecurityError/)
  globalThis.localStorage.getItem = getItem
  globalThis.localStorage.removeItem = rm
  assert.equal(
    readItem(STORAGE_KEY.speedPreset),
    saved.get(STORAGE_KEY.speedPreset) ?? null,
  )
  assert.deepEqual(storageUi.failed, {})
})

const root = new URL('..', import.meta.url).pathname
const walk = (dir) =>
  readdirSync(dir).flatMap((name) => {
    const p = join(dir, name)
    return statSync(p).isDirectory() ? walk(p) : [p]
  })
const isCode = (p) => /\.(ts|tsx|js|mjs)$/.test(p)
const files = walk(join(root, 'src')).filter(isCode)
const tracked = execFileSync(
  'git',
  ['ls-files', '--cached', '--others', '--exclude-standard', 'src'],
  {
    cwd: root,
    encoding: 'utf8',
  },
)
  .split('\n')
  .filter(isCode)
ok(`the key scan reads every tracked src file (${files.length})`, () => {
  assert.deepEqual(
    files.map((p) => relative(root, p)).sort(),
    [...tracked].sort(),
  )
})

const keys = [...Object.values(STORAGE_KEY), panelOpenKey('')]
const quoted = new RegExp(
  `(['"\`])(${keys.map((k) => k.replace(/\./g, '\\.')).join('|')})`,
)
ok('storage keys are spelled only in src/utils/storage.ts', () => {
  const offenders = files
    .filter((p) => !p.endsWith('src/utils/storage.ts'))
    .flatMap((p) =>
      readFileSync(p, 'utf8')
        .split('\n')
        .map((line, i) => [line, i])
        .filter(([line]) => quoted.test(line))
        .map(([line, i]) => `${relative(root, p)}:${i + 1}: ${line.trim()}`),
    )
  assert.deepEqual(offenders, [], 'import STORAGE_KEY instead')
})

console.log(`\n${n} storage checks passed`)
