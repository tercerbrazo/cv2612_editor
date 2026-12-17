/*
 * Pure builder for the full-sync MIDI message list. This IS the sync
 * protocol: syncMidi() in context.tsx emits exactly this list through
 * MidiIO, and the wire-level tests (scripts/gen-sync-stream.mjs + the
 * firmware's native suite) replay it against the real firmware parser.
 * Change the sync order or encoding HERE and nowhere else.
 */
import {
  CHANNEL_PARAMS,
  MidiCommands,
  OPERATOR_PARAMS,
  SettingParamEnum,
} from '../enums.ts'
import { calculate_crc32 } from './checksum.ts'
import { getParamMeta, getParamMidiCc } from './paramsHelpers.ts'
import { COMMANDS_CHANNEL } from './settingsCC.ts'

// [midi channel, cc number, value] — MidiIO.sendCC arguments
type CcMessage = [number, number, number]

const SC_IDXS = [0, 1, 2, 3] as const
const CH_IDXS = [0, 1, 2, 3, 4, 5] as const
const OP_IDXS = [0, 1, 2, 3] as const
const SETTING_PARAMS = Object.values(SettingParamEnum)
const BINDING_CMDS = [
  MidiCommands.BIND_X,
  MidiCommands.BIND_Y,
  MidiCommands.BIND_Z,
] as const

const paramMessage = (
  id: Param,
  sid: SceneId,
  cid: ChannelId,
  op: OperatorId,
  val: number,
): CcMessage => {
  const { bits, min, max } = getParamMeta(id)
  const { ch, cc } = getParamMidiCc(id, sid, cid, op)
  // out of range would wrap in the 7-bit data byte and land as another value
  const clamped = val < min ? min : val > max ? max : val
  if (clamped !== val)
    console.warn(
      `param ${id}: value ${val} out of range [${min},${max}], clamped`,
    )
  return [ch, cc, clamped << (7 - bits)]
}

const cmd = (c: MidiCommands, val = 127): CcMessage => [
  COMMANDS_CHANNEL,
  c,
  val,
]

// the CRC chunks VERIFY and SYNC end with, low nibble first
const crcMessages = (state: State): CcMessage[] => {
  const crc32 = calculate_crc32(state)
  return Array.from({ length: 8 }, (_, index) =>
    cmd(
      MidiCommands.SEND_CRC32_CHUNK,
      (index << 4) | ((crc32 >> (index * 4)) & 0x0f),
    ),
  )
}

// everything SYNC sends before the CRC
const buildStateMessages = (state: State): CcMessage[] => {
  const out: CcMessage[] = []

  // clear all bindings first
  out.push(clearBindingsMessage())

  // settings
  for (const id of SETTING_PARAMS) {
    out.push(settingMessage(id, state.settings[id]))
  }

  // sequence
  out.push(cmd(MidiCommands.CLEAR_SEQ))
  state.settings.sequence.forEach((seq, voice) => {
    seq.forEach((step_on, step_index) => {
      if (step_on) {
        out.push(cmd(MidiCommands.SET_SEQ_STEP_ON, voice * 16 + step_index))
      }
    })
  })

  out.push(...patchMessages(state.patches[state.pid]))
  out.push(...bindingMessages(state.bindings))
  return out
}

type SoundPatch = Pick<Patch, 'routing' | 'scenes'>

// routing, then each scene's lfo and cells: what the module plays
const patchMessages = (patch: SoundPatch): CcMessage[] => {
  const out: CcMessage[] = []
  for (const cid of CH_IDXS) {
    out.push(paramMessage('lr', 0, cid, 0, patch.routing[cid]))
  }
  for (const sid of SC_IDXS) {
    const scene = patch.scenes[sid]
    out.push(paramMessage('lfo', sid, 0, 0, scene.lfo))
    for (const cid of CH_IDXS) {
      const ch = scene.channels[cid]
      for (const id of CHANNEL_PARAMS) {
        out.push(paramMessage(id, sid, cid, 0, ch[id]))
      }
      for (const o of OP_IDXS) {
        for (const id of OPERATOR_PARAMS) {
          out.push(paramMessage(id, sid, cid, o, ch.operators[o][id]))
        }
      }
    }
  }
  return out
}

// binds only: the module adds them to whatever it holds, so CLEAR_BINDINGS goes first
const bindingMessages = (bindings: State['bindings']): CcMessage[] =>
  bindings.flatMap((list, index) =>
    list.map((bi) => cmd(BINDING_CMDS[index], 64 + bi)),
  )

const settingMessage = (id: SettingParam, val: number): CcMessage =>
  paramMessage(id, 0, 0, 0, val)

const clearBindingsMessage = (): CcMessage => cmd(MidiCommands.CLEAR_BINDINGS)

// the whole SYNC on the wire, as the firmware's native suite replays it
const buildSyncMessages = (state: State): CcMessage[] => [
  ...buildStateMessages(state),
  ...crcMessages(state),
]

export type { CcMessage, SoundPatch }
export {
  bindingMessages,
  buildStateMessages,
  buildSyncMessages,
  clearBindingsMessage,
  crcMessages,
  paramMessage,
  patchMessages,
  settingMessage,
}
