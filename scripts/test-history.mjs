// The Ctrl+Z history: steps, redo, a drag as one step, the depth cap, and a seeded walk against a model.
import assert from 'node:assert/strict'
import { HISTORY_DEPTH, History } from '../src/utils/history.ts'
import { rng } from './furnace-oracle.mjs'

// a document edited step by step: `doc` is what the app holds, h what it remembers
const editor = (depth) => {
  const h = new History(depth)
  let doc = 0
  return {
    h,
    get doc() {
      return doc
    },
    edit(to, key = 'k', gesture = Math.random()) {
      h.record(doc, `set ${to}`, key, gesture)
      doc = to
    },
    undo() {
      const s = h.undo(doc)
      if (s) doc = s.doc
      return s?.label ?? null
    },
    redo() {
      const s = h.redo(doc)
      if (s) doc = s.doc
      return s?.label ?? null
    },
  }
}

{
  const e = editor()
  assert.equal(e.undo(), null, 'nothing to undo at first')
  assert.equal(e.redo(), null, 'nothing to redo at first')
  e.edit(1)
  e.edit(2)
  e.edit(3)
  assert.equal(e.undo(), 'set 3', 'the label of the step undone')
  assert.equal(e.doc, 2)
  assert.equal(e.undo(), 'set 2')
  assert.equal(e.doc, 1)
  assert.equal(e.redo(), 'set 2', 'redo names the step it does again')
  assert.equal(e.doc, 2)
  assert.deepEqual([e.h.undoCount, e.h.redoCount], [2, 1])
  e.edit(9)
  assert.equal(e.h.redoCount, 0, 'a new edit clears redo')
  assert.equal(e.redo(), null)
  assert.equal(e.doc, 9)
  assert.equal(e.undo(), 'set 9')
  assert.equal(e.undo(), 'set 2')
  assert.equal(e.undo(), 'set 1')
  assert.equal(e.doc, 0, 'undo all: the first state')
  assert.equal(e.undo(), null)
  assert.equal(e.doc, 0)
}

// a drag: the same key in one gesture joins the step; another key or gesture starts one
{
  const e = editor()
  for (const v of [10, 20, 30, 40]) e.edit(v, 'tl', 7)
  assert.equal(e.h.undoCount, 1, 'four moves of one drag are one step')
  assert.equal(e.undo(), 'set 10', 'the step keeps the label of its first move')
  assert.equal(e.doc, 0, 'one undo goes back to before the drag')
  e.edit(1, 'tl', 8)
  e.edit(2, 'tl', 9)
  assert.equal(e.h.undoCount, 2, 'two drags are two steps')
  e.edit(3, 'ar', 9)
  assert.equal(
    e.h.undoCount,
    3,
    'another parameter in the same gesture is its own step',
  )
  e.undo()
  e.redo()
  e.edit(4, 'ar', 9)
  assert.equal(
    e.h.undoCount,
    4,
    'a step that came back by redo takes no later edit into it',
  )
}

// the cap: the oldest steps go, the newest stay
{
  assert.equal(HISTORY_DEPTH, 100)
  const e = editor()
  for (let i = 1; i <= HISTORY_DEPTH + 25; i++) e.edit(i)
  assert.equal(e.h.undoCount, HISTORY_DEPTH, 'never more than the depth')
  while (e.undo() !== null);
  assert.equal(e.doc, 25, 'undo all stops at the oldest step kept')
  e.h.clear()
  assert.deepEqual([e.h.undoCount, e.h.redoCount], [0, 0], 'clear empties both')
}

// seeded walk: edits, drags, undo and redo against a list model of the stacks
let walked = 0
let trimmedSeeds = 0
for (let seed = 1; seed <= 200; seed++) {
  const r = rng(seed)
  const depth = 1 + Math.floor(r() * 12)
  const e = editor(depth)
  const past = []
  let future = []
  let lastKey = null
  let lastGesture = null
  let joinable = false
  let trimmed = false
  const first = e.doc
  for (let i = 0; i < 60; i++) {
    const x = r()
    if (x < 0.45) {
      const key = r() < 0.5 ? 'a' : 'b'
      const gesture = r() < 0.4 && lastGesture !== null ? lastGesture : i
      const to = 1000 * seed + i
      if (!(joinable && key === lastKey && gesture === lastGesture)) {
        past.push(e.doc)
        if (past.length > depth) {
          past.shift()
          trimmed = true
        }
      }
      future = []
      e.edit(to, key, gesture)
      ;[lastKey, lastGesture, joinable] = [key, gesture, true]
    } else if (x < 0.75) {
      const want = past.length ? past.at(-1) : e.doc
      if (past.length) future.push(e.doc)
      past.pop()
      e.undo()
      joinable = false
      assert.equal(e.doc, want, `seed ${seed} step ${i}: undo`)
    } else {
      const want = future.length ? future.at(-1) : e.doc
      if (future.length) past.push(e.doc)
      future.pop()
      e.redo()
      joinable = false
      assert.equal(e.doc, want, `seed ${seed} step ${i}: redo`)
    }
    assert.deepEqual(
      [e.h.undoCount, e.h.redoCount],
      [past.length, future.length],
      `seed ${seed} step ${i}: stack depths`,
    )
    walked++
  }
  const tip = future.length ? future[0] : e.doc
  const oldest = past.length ? past[0] : e.doc
  while (e.undo() !== null);
  assert.equal(e.doc, oldest, `seed ${seed}: undo all reaches the oldest kept`)
  if (!trimmed)
    assert.equal(e.doc, first, `seed ${seed}: nothing trimmed: the first state`)
  else trimmedSeeds++
  while (e.redo() !== null);
  assert.equal(e.doc, tip, `seed ${seed}: redo all reaches the newest state`)
}
console.log(
  `history: steps, redo cleared by an edit, a drag as one step, depth ${HISTORY_DEPTH}, ${walked} seeded steps against the model (${trimmedSeeds} of 200 walks past their cap)`,
)
