// Binding presets: each one's exact CC sequence, bindings and X/Y/Z modes, against a table
// copied by hand from the design (binding index = param + 10·op, op0=S1 op1=S3 op2=S2 op3=S4).
import assert from 'node:assert/strict'
import {
  BINDING_PRESETS,
  BINDING_PRESETS_SINCE,
  bindingPresetPlan,
} from '../src/utils/bindingPresets.ts'
import { ccSource, sinceOf } from '../src/utils/fwFeatures.ts'
import { MidiCommands } from '../src/utils/midiCommands.gen.ts'

let checks = 0
const ok = (label) => {
  checks++
  console.log(`ok - ${label}`)
}

const OVERRIDE = 0
const MORPH = 1
// kit: X/Y/Z replaced whole; block: only the axes it names
const DOC = [
  {
    name: 'Plaits FM',
    kit: true,
    axes: { x: [11], y: [12], z: [3] },
    modes: { x: OVERRIDE, y: OVERRIDE, z: OVERRIDE },
  },
  {
    name: 'Performer',
    kit: true,
    axes: {
      x: [11, 21],
      y: [0, 5],
      z: [7, 17, 27, 37, 9, 19, 29, 39, 10, 20, 30, 40],
    },
    modes: { x: OVERRIDE, y: OVERRIDE, z: OVERRIDE },
  },
  {
    name: 'Double morph',
    kit: true,
    axes: {
      x: [
        6, 16, 26, 36, 7, 17, 27, 37, 8, 18, 28, 38, 9, 19, 29, 39, 10, 20, 30,
        40,
      ],
      y: [12, 22, 32, 42, 13, 23, 33, 43],
      z: [11, 21],
    },
    modes: { x: MORPH, y: MORPH, z: MORPH },
  },
  {
    name: 'Chords',
    kit: true,
    axes: { x: [11, 3], y: [], z: [] },
    modes: { x: MORPH },
  },
  {
    name: 'Carrier mix',
    kit: false,
    axes: { x: [31, 41] },
    modes: { x: MORPH },
  },
  {
    name: 'Modulator ratio',
    kit: false,
    axes: { z: [12] },
    modes: { z: OVERRIDE },
  },
  { name: 'Growl', kit: false, axes: { z: [0, 4] }, modes: { z: OVERRIDE } },
]

const AXES = ['x', 'y', 'z']
const BIND = [MidiCommands.BIND_X, MidiCommands.BIND_Y, MidiCommands.BIND_Z]
const CMD_CH = 15
const HI = 64
const MODE_PARAM = { x: 'mmx', y: 'mmy', z: 'mmz' }
// the design: mmx/mmy/mmz are CC 30-32 on the settings channel (MIDI 15)
const SETTINGS_CH = 14
const MODE_CC = { mmx: 30, mmy: 31, mmz: 32 }

assert.deepEqual(
  BINDING_PRESETS.map((p) => p.name),
  DOC.map((d) => d.name),
  'the seven presets, in the design order',
)
ok(`${BINDING_PRESETS.length} presets, named and ordered as designed`)

const STARTS = {
  empty: [[], [], []],
  // X holds what Carrier mix binds and more; Z holds Growl's lfo; Y holds Modulator ratio's MUL
  busy: [
    [31, 5, 22],
    [12, 33],
    [0, 7],
  ],
}
const MODES_BEFORE = { mmx: 2, mmy: 2, mmz: 2 }

const expected = (doc, start) => {
  const msgs = []
  let next
  if (doc.kit) {
    msgs.push([CMD_CH, MidiCommands.CLEAR_BINDINGS, 127])
    next = AXES.map((a) => [...(doc.axes[a] ?? [])])
  } else {
    next = start.map((l) => [...l])
    const named = Object.keys(doc.axes).map((a) => AXES.indexOf(a))
    const taking = new Set(Object.values(doc.axes).flat())
    for (const ax of named) {
      for (const bi of start[ax]) msgs.push([CMD_CH, BIND[ax], bi])
      next[ax] = []
    }
    for (let ax = 0; ax < 3; ax++) {
      if (named.includes(ax)) continue
      for (const bi of start[ax])
        if (taking.has(bi)) msgs.push([CMD_CH, BIND[ax], bi])
      next[ax] = next[ax].filter((bi) => !taking.has(bi))
    }
    for (const ax of named) next[ax] = [...doc.axes[AXES[ax]]]
  }
  for (const [ax, a] of AXES.entries())
    if (doc.kit || a in doc.axes)
      for (const bi of doc.axes[a] ?? []) msgs.push([CMD_CH, BIND[ax], HI + bi])
  const modes = {}
  for (const [a, m] of Object.entries(doc.modes)) modes[MODE_PARAM[a]] = m
  const modeMsgs = Object.entries(modes)
    .filter(([id, m]) => MODES_BEFORE[id] !== m)
    .map(([id, m]) => [SETTINGS_CH, MODE_CC[id], m])
  return { msgs: [...msgs, ...modeMsgs], next, modes }
}

for (const [i, doc] of DOC.entries()) {
  const preset = BINDING_PRESETS[i]
  for (const [startName, start] of Object.entries(STARTS)) {
    const want = expected(doc, start)
    const plan = bindingPresetPlan(start, MODES_BEFORE, preset)
    assert.deepEqual(
      plan.messages,
      want.msgs,
      `${doc.name} from ${startName} bindings: the CCs on the wire`,
    )
    assert.deepEqual(
      plan.bindings,
      want.next,
      `${doc.name} from ${startName} bindings: the editor's bindings after it`,
    )
    assert.deepEqual(
      plan.modes,
      want.modes,
      `${doc.name}: the X/Y/Z modes it sets`,
    )
    const all = plan.bindings.flat()
    assert.equal(
      new Set(all).size,
      all.length,
      `${doc.name} from ${startName}: each parameter on one axis only`,
    )
  }
  ok(
    `${doc.name}: ${expected(doc, STARTS.empty).msgs.length} CCs from empty bindings, ${expected(doc, STARTS.busy).msgs.length} from busy ones`,
  )
}

// a block leaves the axes it doesn't name as they were, minus the parameters it takes
{
  const plan = bindingPresetPlan(STARTS.busy, MODES_BEFORE, BINDING_PRESETS[4])
  assert.deepEqual(plan.bindings[1], [12, 33], 'Carrier mix leaves Y alone')
  assert.deepEqual(plan.bindings[2], [0, 7], 'Carrier mix leaves Z alone')
  assert.equal(plan.modes.mmy, undefined, 'Carrier mix keeps the Y mode')
  const ratio = bindingPresetPlan(STARTS.busy, MODES_BEFORE, BINDING_PRESETS[5])
  assert.deepEqual(
    ratio.bindings[1],
    [33],
    'Modulator ratio takes MUL S1 off Y: a parameter follows one axis',
  )
  ok('a block touches only its axis and the parameters it takes')
}

// the mode CC is not resent when the axis is already in that mode
{
  const plan = bindingPresetPlan(
    [[], [], []],
    { mmx: 0, mmy: 0, mmz: 0 },
    BINDING_PRESETS[0],
  )
  assert.equal(plan.messages.filter(([ch]) => ch === SETTINGS_CH).length, 0)
  ok('a mode already set is not sent again')
}

// the fw gate covers every CC a preset can send: none goes out to a module that lacks it
{
  const sinces = new Set(BINDING_PRESETS_SINCE)
  const sources = new Set()
  for (const preset of BINDING_PRESETS)
    for (const start of Object.values(STARTS))
      for (const modes of [MODES_BEFORE, { mmx: 0, mmy: 1, mmz: 0 }])
        for (const [ch, cc] of bindingPresetPlan(start, modes, preset)
          .messages) {
          const src = ccSource(ch, cc)
          sources.add(JSON.stringify(src))
          assert.ok(
            sinces.has(sinceOf(src)),
            `${preset.name} sends ${JSON.stringify(src)}, which the preset gate does not check`,
          )
        }
  // CLEAR_BINDINGS, BIND_X/Y/Z and mmx/mmy/mmz: counted from the design, not from the code
  assert.equal(sources.size, 7, `the presets send ${[...sources].join(' ')}`)
  ok('the fw gate checks the 7 kinds of CC the presets send')
}

console.log(`\n${checks} checks passed`)
