// Shortcuts act for the view on screen, dialogs go through one primitive, entry names never clash,
// and no page animates a fragment scroll.
import assert from 'node:assert/strict'
import { readdirSync, readFileSync } from 'node:fs'
import { join, relative } from 'node:path'
import ts from 'typescript'
import { nextStop } from '../src/utils/focusStops.ts'
import { nameAmong } from '../src/utils/names.ts'
import {
  KEY_SCOPE,
  keyForView,
  listenForView,
  viewUi,
} from '../src/view-keys.ts'

const ROOT = new URL('../', import.meta.url).pathname
const walk = (dir, ext) =>
  readdirSync(join(ROOT, dir), { withFileTypes: true, recursive: true })
    .filter((e) => e.isFile() && ext.test(e.name))
    .map((e) => relative(ROOT, join(e.parentPath, e.name)))
const SRC = walk('src', /\.(ts|tsx|js)$/)
// counted by another path: a walk that read nothing would pass every check below
assert.ok(
  SRC.includes('src/patch.tsx') && SRC.includes('src/modal.tsx'),
  'fixture: the walk reads src/',
)
const read = (f) => readFileSync(join(ROOT, f), 'utf8')
const failures = []
let checks = 0
const check = (ok, why) => {
  checks++
  if (!ok) failures.push(why)
}

// keyForView: [view, shown, scope of the focused control or null, acts]
const target = (scope) =>
  scope === undefined
    ? null
    : {
        closest: (sel) =>
          sel === `[${KEY_SCOPE}]` && scope !== null
            ? { getAttribute: () => scope }
            : null,
      }
for (const [view, shown, scope, acts] of [
  ['editor', 'editor', undefined, true],
  ['editor', 'editor', null, true],
  ['editor', 'editor', 'editor', true],
  ['editor', 'editor', 'settings', false],
  ['editor', 'editor', 'system', false],
  ['editor', 'system', null, false],
  ['editor', 'manual', null, false],
  ['editor', 'monitor', 'editor', false],
  ['system', 'system', 'system', true],
])
  check(
    keyForView(view, shown, target(scope)) === acts,
    `keyForView(${view}, shown ${shown}, focus in ${scope}) must be ${acts}`,
  )
check(
  keyForView('editor', 'editor', target('settings'), true) &&
    !keyForView('editor', 'editor', target('system'), true) &&
    !keyForView('editor', 'system', target('settings'), true),
  'keyForView with settings: the settings too, on the same view only',
)

// listenForView: a handler hears its event only while its view is shown, and not after cleanup
const listening = new Map()
globalThis.document = {
  addEventListener: (t, f) => listening.set(t, f),
  removeEventListener: (t, f) => listening.get(t) === f && listening.delete(t),
}
const heard = []
const stop = listenForView('editor', {
  keydown: (e) => heard.push(`key ${e.n}`),
  paste: (e) => heard.push(`paste ${e.n}`),
})
check(
  [...listening.keys()].join() === 'keydown,paste',
  `listenForView listens for ${[...listening.keys()]}`,
)
for (const [shown, n] of [
  ['editor', 1],
  ['system', 2],
  ['manual', 3],
  ['editor', 4],
]) {
  viewUi.shown = shown
  for (const type of ['keydown', 'paste'])
    listening.get(type)({ type, n, target: null })
}
check(
  heard.join() === 'key 1,paste 1,key 4,paste 4',
  `listenForView heard ${heard.join()} (only views 1 and 4 are the editor)`,
)
stop()
check(listening.size === 0, 'listenForView cleanup leaves listeners behind')
delete globalThis.document

// nextStop: [stops, at, Shift, next]
for (const [n, at, back, next] of [
  [3, 0, false, 1],
  [3, 2, false, 0],
  [3, 0, true, 2],
  [3, 1, true, 0],
  [3, -1, false, 0],
  [3, -1, true, 2],
  [1, 0, false, 0],
  [0, -1, false, -1],
])
  check(
    nextStop(n, at, back) === next,
    `nextStop(${n}, ${at}, ${back}) must be ${next}`,
  )

// nameAmong: [entries, typed, self, name]
const lib = {
  a: { name: 'Bass' },
  b: { name: 'Bass (2)' },
  c: { name: 'Harp' },
}
for (const [typed, self, name] of [
  ['Bass', undefined, 'Bass (3)'],
  ['Bass', 'b', 'Bass (2)'],
  ['Bass', 'a', 'Bass'],
  ['Harp', 'c', 'Harp'],
  ['Harp', 'a', 'Harp (2)'],
  ['Flute', undefined, 'Flute'],
])
  check(
    nameAmong(lib, typed, self) === name,
    `nameAmong("${typed}", self ${self}) must be "${name}", got "${nameAmong(lib, typed, self)}"`,
  )

// page-wide key and clipboard listeners: these three see every key by design, the rest use listenForView
const KEY_EVENTS = '(keydown|keyup|keypress|copy|cut|paste)'
const LISTENER = new RegExp(
  `addEventListener\\(\\s*['"\`]${KEY_EVENTS}['"\`]|\\[[^\\]]*['"]${KEY_EVENTS}['"][^\\]]*\\]\\s*(as const)?\\)`,
  'g',
)
const ANY_VIEW = {
  'src/escape.ts': 'Escape closes the top popup, on any view',
  'src/context.tsx': 'counts gestures for undo steps, acts on nothing',
  'src/audio/live.ts': 'resumes the audio context',
}
let listeners = 0
for (const f of SRC) {
  const hits = read(f).match(LISTENER) ?? []
  listeners += hits.length
  check(
    !hits.length || f in ANY_VIEW,
    `${f}: ${hits.length} page-wide key/clipboard listener(s); use listenForView (src/view-keys.ts)`,
  )
}
check(
  listeners >= 3,
  `the listener sweep found ${listeners}, expected the 3 allowed ones at least`,
)

// dialogs: one primitive owns role=dialog and aria-modal
for (const f of SRC) {
  const n = (
    read(f).match(/role=["{']dialog|role: ['"]dialog|aria-modal/g) ?? []
  ).length
  check(
    f === 'src/modal.tsx' ? read(f).includes('aria-modal="true"') : n === 0,
    `${f}: ${n} role=dialog / aria-modal; dialogs go through Dialog (src/modal.tsx)`,
  )
}

// entry names: patches and library entries are written and renamed only through nameAmong
const WRITE = /state\.(patches|library)\[[^\]]+\]\s*=(?!=)/g
const NAMED = /\.name\s*=(?!=)([^\n]*)/g
// read back from history or migrated at load: not a name the user types
const NAME_WRITES_ELSEWHERE = new Set([
  'src/utils/persist.ts',
  'src/utils/shareLink.ts',
  'src/bank-files.ts',
])
for (const f of SRC) {
  const text = read(f)
  const writes = (text.match(WRITE) ?? []).length
  check(
    f === 'src/context.tsx' ? writes === 3 : writes === 0,
    `${f}: ${writes} direct writes to state.patches / state.library; add through addPatch / addToLibrary`,
  )
  if (NAME_WRITES_ELSEWHERE.has(f)) continue
  for (const [, rhs] of text.matchAll(NAMED))
    check(
      rhs.includes('nameAmong(') || rhs.trim() === 'doc.patch.name',
      `${f}: a name set without nameAmong: "${rhs.trim()}"`,
    )
}

// a handler reads state, not the render's snapshot: a field the render did not read is stale there
const TSX = SRC.filter((f) => f.endsWith('.tsx'))
let snapshotObjects = 0
for (const f of TSX) {
  const sf = ts.createSourceFile(
    f,
    read(f),
    ts.ScriptTarget.Latest,
    true,
    ts.ScriptKind.TSX,
  )
  const snaps = new Set()
  const stale = []
  const visit = (node, handler) => {
    if (
      ts.isVariableDeclaration(node) &&
      ts.isIdentifier(node.name) &&
      node.initializer?.getText().startsWith('useSnapshot(')
    )
      snaps.add(node.name.text)
    if (ts.isJsxAttribute(node) && /^on[A-Z]/.test(node.name.getText()))
      handler = node.name.getText()
    if (
      handler &&
      ts.isPropertyAccessExpression(node) &&
      ts.isIdentifier(node.expression) &&
      snaps.has(node.expression.text)
    )
      stale.push(`${handler} ${node.getText()}`)
    ts.forEachChild(node, (c) => visit(c, handler))
  }
  visit(sf, null)
  snapshotObjects += snaps.size
  check(
    !stale.length,
    `${f}: snapshot read in a handler (${stale.join(', ')}); read state there`,
  )
}
check(
  snapshotObjects >= 10,
  `the snapshot sweep found ${snapshotObjects} useSnapshot objects, expected 10 at least`,
)

// no smooth scroll: a fragment link animates while the page above it grows, and lands short
const STYLES = [
  ...walk('public', /\.(css|html)$/),
  ...walk('src', /\.(sass|scss|css)$/),
]
check(
  STYLES.includes('public/manual-doc/manual.css'),
  'fixture: the walk reads the manual css',
)
for (const f of STYLES)
  check(
    !/scroll-behavior\s*:\s*smooth/.test(read(f)),
    `${f}: scroll-behavior: smooth`,
  )

assert.deepEqual(failures, [], failures.join('\n'))
console.log(
  `ok - ${checks} checks: view-scoped shortcuts, one dialog primitive, free entry names, no snapshot in handlers, no smooth scroll`,
)
