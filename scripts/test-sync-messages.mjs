// The SYNC stream's framing, in literal values: what the firmware's parser is handed.
import assert from 'node:assert/strict'
import { MidiCommands } from '../src/utils/midiCommands.gen.ts'
import {
  getParamBindingIndex,
  getParamMeta,
  getParamMidiCc,
} from '../src/utils/paramsHelpers.ts'
import {
  buildStateMessages,
  buildSyncMessages,
  paramMessage,
  settingsMessages,
} from '../src/utils/syncMessages.ts'
import { EXPECTED, state } from './vector-states.mjs'

const commands = (msgs, c) =>
  msgs.filter(([ch, cc]) => ch === 15 && cc === c).map((m) => m[2])

{
  const msgs = buildSyncMessages(state(false))
  const crc = EXPECTED.default >>> 0
  assert.deepEqual(
    msgs.slice(-8),
    [0, 1, 2, 3, 4, 5, 6, 7].map((i) => [
      15,
      MidiCommands.SEND_CRC32_CHUNK,
      (i << 4) | ((crc >>> (4 * i)) & 0xf),
    ]),
    `CRC 0x${crc.toString(16)} goes out low nibble first, chunk index in the high nibble`,
  )
  assert.equal(
    commands(msgs, MidiCommands.SEND_CRC32_CHUNK).length,
    8,
    'eight chunks and only at the end',
  )
  console.log('ok - sync: the CRC closes the stream in 8 indexed nibbles')
}

{
  const rich = buildStateMessages(state(true))
  assert.deepEqual(
    rich[0],
    [15, MidiCommands.CLEAR_BINDINGS, 127],
    'bindings cleared first',
  )
  assert.deepEqual(
    commands(rich, MidiCommands.SET_SEQ_STEP_ON),
    [0, 8, 17, 25, 34, 42, 51, 59, 68, 76, 85, 93],
    'voice v steps v and v+8, as voice*16+step',
  )
  const clear = rich.findIndex(
    ([ch, cc]) => ch === 15 && cc === MidiCommands.CLEAR_SEQ,
  )
  const firstStep = rich.findIndex(
    ([ch, cc]) => ch === 15 && cc === MidiCommands.SET_SEQ_STEP_ON,
  )
  assert.ok(
    clear >= 0 && clear < firstStep,
    `CLEAR_SEQ at ${clear} precedes the first step at ${firstStep}`,
  )

  const empty = state(false)
  empty.settings.sequence = empty.settings.sequence.map((s) => s.map(() => 0))
  const msgs = buildStateMessages(empty)
  assert.deepEqual(
    commands(msgs, MidiCommands.CLEAR_SEQ),
    [127],
    'an empty sequence still clears the module once: its old steps would survive',
  )
  assert.deepEqual(commands(msgs, MidiCommands.SET_SEQ_STEP_ON), [])
  console.log(
    'ok - sync: bindings cleared, sequence cleared then 12 steps set, an empty one cleared too',
  )
}

// the settings written whole (a factory reset): each changed setting and step, nothing else
{
  const prev = state(false).settings
  const next = state(true).settings
  const settingsOf = (st) =>
    new Map(
      buildStateMessages(st)
        .filter(([ch]) => ch === 14)
        .map(([ch, cc, v]) => [`${ch}:${cc}`, v]),
    )
  const before = settingsOf(state(false))
  const changed = [...settingsOf(state(true))].filter(
    ([k, v]) => before.get(k) !== v,
  )
  const msgs = settingsMessages(prev, next)
  assert.ok(changed.length > 0, 'fixture: the two states differ in settings')
  assert.deepEqual(
    msgs.filter(([ch]) => ch === 14).map(([ch, cc, v]) => [`${ch}:${cc}`, v]),
    changed,
    'a whole-settings write sends the changed settings as a sync would',
  )
  const steps = new Set(
    prev.sequence.flatMap((seq, v) =>
      seq.flatMap((on, i) => (on ? [`${v}:${i}`] : [])),
    ),
  )
  for (const [, c, val] of msgs.filter(([ch]) => ch === 15)) {
    const k = `${Math.floor(val / prev.sequence[0].length)}:${val % prev.sequence[0].length}`
    if (c === MidiCommands.SET_SEQ_STEP_ON) steps.add(k)
    else if (c === MidiCommands.SET_SEQ_STEP_OFF) steps.delete(k)
    else assert.fail(`a whole-settings write sent command ${c}`)
  }
  assert.deepEqual(
    [...steps].sort(),
    next.sequence
      .flatMap((seq, v) => seq.flatMap((on, i) => (on ? [`${v}:${i}`] : [])))
      .sort(),
    'its step messages turn the old sequence into the new one',
  )
  assert.deepEqual(settingsMessages(next, next), [], 'unchanged: nothing')
  for (const [what, args] of [
    ['no parameter', [undefined, 0, 0, 0, 0]],
    ['an unknown parameter', ['settings', 0, 0, 0, 0]],
    ['no value', ['tl', 0, 0, 0, undefined]],
    ['a value that is not a number', ['tl', 0, 0, 0, {}]],
    ['a fraction', ['lb', 0, 0, 0, 1.5]],
  ])
    assert.throws(
      () => paramMessage(...args),
      `paramMessage with ${what} must refuse, not send a CC`,
    )
  for (const [what, call] of [
    ['getParamMeta', () => getParamMeta('settings')],
    ['getParamMidiCc', () => getParamMidiCc('settings', 0, 0, 0)],
  ])
    assert.throws(call, `${what} of an unknown parameter must refuse`)
  console.log(
    `ok - settings written whole: ${msgs.length} messages for the changed settings and steps; paramMessage refuses 5 malformed calls`,
  )
}

{
  // SSG-EG: CC 55-58 for operators 1-4 of scenes A/C, 59-62 of B/D; channels 1-6 A/B, 7-12 C/D
  for (const sid of [0, 1, 2, 3])
    for (const cid of [0, 5])
      for (const op of [0, 1, 2, 3]) {
        assert.deepEqual(
          getParamMidiCc('ssg', sid, cid, op),
          { ch: cid + (sid >= 2 ? 6 : 0), cc: 55 + (sid & 1) * 4 + op },
          `SSG-EG scene ${'ABCD'[sid]} voice ${cid + 1} op ${op}`,
        )
        assert.equal(
          getParamBindingIndex('ssg', op),
          undefined,
          'SSG-EG has no binding of its own',
        )
      }
  assert.equal(getParamMeta('ssg').bits, 4)
  assert.deepEqual(
    paramMessage('ssg', 3, 2, 1, 13),
    [8, 60, 13 << 3],
    'SSG-EG 13 for scene D voice 3 op 1',
  )
  console.log('ok - SSG-EG: CC 55-62 per scene pair, value << 3, no binding')
}
