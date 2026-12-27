// The receive-channel menu never offers the channels the module reads as settings and commands.
import assert from 'node:assert/strict'
import {
  COMMANDS_CHANNEL,
  MidiChannelEnum,
  SETTINGS_CHANNEL,
} from '../src/enums.ts'
import { MOD_MODE_NAMES } from '../src/utils/modModes.ts'
import {
  getParamOptions,
  RESERVED_RECEIVE_CHANNELS,
} from '../src/utils/paramsHelpers.ts'

const values = (opts) => opts.map((o) => o.value)

assert.deepEqual(
  [...RESERVED_RECEIVE_CHANNELS].sort(),
  [SETTINGS_CHANNEL, COMMANDS_CHANNEL].sort(),
)
const fresh = values(getParamOptions('rc', MidiChannelEnum.OMNI))
assert.equal(fresh.length, 15, `14 channels + omni, got ${fresh}`)
for (const ch of RESERVED_RECEIVE_CHANNELS)
  assert.ok(!fresh.includes(ch), `channel ${ch + 1} offered for receiving`)
assert.ok(fresh.includes(MidiChannelEnum.OMNI))

// a module already set to a reserved channel still shows it, marked, so the user can leave it
const stuck = getParamOptions('rc', SETTINGS_CHANNEL)
const own = stuck.find((o) => o.value === SETTINGS_CHANNEL)
assert.ok(own, 'the current reserved channel vanished from the menu')
assert.match(own.label, /reserved/)
assert.ok(!values(stuck).includes(COMMANDS_CHANNEL))

// option values are the enum values the module receives, not list positions
for (const id of ['pm', 'qz', 'mo'])
  for (const [i, o] of getParamOptions(id).entries()) assert.equal(o.value, i)
const ch14 = getParamOptions('rc').find((o) => o.label === 'CH14')
assert.equal(ch14.value, 13)
const omni = getParamOptions('rc').find((o) => o.label === 'OMNI')
assert.equal(omni.value, MidiChannelEnum.OMNI)

console.log(
  'ok - settings menus: receive channel skips 15/16, values are what the module gets',
)

// the mode menus are reordered for reading; each option must still send its own mode's MIDI value
for (const id of ['mmx', 'mmy', 'mmz'])
  for (const o of getParamOptions(id, 0))
    assert.equal(
      MOD_MODE_NAMES[o.value],
      o.label,
      `${id}: ${o.label} sends ${o.value}, which the module reads as ${MOD_MODE_NAMES[o.value]}`,
    )
