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
import { settingsAsKnownBy, type TargetVersion } from './fwFeatures.ts'
import {
  CRC32_CHUNK_BITS,
  CRC32_CHUNKS,
  PARAM_INDEX_HI,
  SEQ_STEP_SLOTS,
} from './fwProtocol.gen.ts'
import { CHANNEL_IDS, OPERATOR_IDS, SCENE_IDS } from './moduleIds.ts'
import { getParamMeta, getParamMidiCc } from './paramsHelpers.ts'
import { COMMANDS_CHANNEL } from './settingsCC.ts'

// [midi channel, cc number, value] — MidiIO.sendCC arguments
type CcMessage = [number, number, number]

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
  if (!Number.isInteger(val)) throw new Error(`param ${id}: no value ${val}`)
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
// the CRC of the state as `target` holds it: settings it lacks hash at their firmware default
const crcMessages = (state: State, target: TargetVersion): CcMessage[] => {
  const crc32 = calculate_crc32({
    ...state,
    settings: settingsAsKnownBy(target, state.settings),
  })
  const nibble = (1 << CRC32_CHUNK_BITS) - 1
  return Array.from({ length: CRC32_CHUNKS }, (_, index) =>
    cmd(
      MidiCommands.SEND_CRC32_CHUNK,
      (index << CRC32_CHUNK_BITS) |
        ((crc32 >> (index * CRC32_CHUNK_BITS)) & nibble),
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
      if (step_on) out.push(seqStepMessage(voice, step_index, true))
    })
  })

  out.push(...patchMessages(state.patches[state.pid]))
  out.push(...bindingMessages(state.bindings))
  return out
}

type SoundPatch = Pick<Patch, 'routing' | 'scenes'>

// one cell's sound; with prev, only the params that differ from it
const instrumentMessages = (
  sid: SceneId,
  cid: ChannelId,
  inst: Instrument,
  prev?: Instrument,
): CcMessage[] => {
  const out: CcMessage[] = []
  for (const id of CHANNEL_PARAMS) {
    if (inst[id] === prev?.[id]) continue
    out.push(paramMessage(id, sid, cid, 0, inst[id]))
  }
  for (const o of OPERATOR_IDS) {
    const op = inst.operators[o]
    const prevOp = prev?.operators[o]
    for (const id of OPERATOR_PARAMS) {
      if (op[id] === prevOp?.[id]) continue
      out.push(paramMessage(id, sid, cid, o, op[id]))
    }
  }
  return out
}

// routing, then each scene's lfo and cells: what the module plays; with prev, only what differs
const patchMessages = (patch: SoundPatch, prev?: SoundPatch): CcMessage[] => {
  const out: CcMessage[] = []
  for (const cid of CHANNEL_IDS) {
    if (patch.routing[cid] === prev?.routing[cid]) continue
    out.push(paramMessage('lr', 0, cid, 0, patch.routing[cid]))
  }
  for (const sid of SCENE_IDS) {
    const scene = patch.scenes[sid]
    const prevScene = prev?.scenes[sid]
    if (scene.lfo !== prevScene?.lfo)
      out.push(paramMessage('lfo', sid, 0, 0, scene.lfo))
    for (const cid of CHANNEL_IDS)
      out.push(
        ...instrumentMessages(
          sid,
          cid,
          scene.channels[cid],
          prevScene?.channels[cid],
        ),
      )
  }
  return out
}

const bindMessage = (axis: BindingId, bi: number): CcMessage =>
  cmd(BINDING_CMDS[axis], PARAM_INDEX_HI + bi)
const unbindMessage = (axis: BindingId, bi: number): CcMessage =>
  cmd(BINDING_CMDS[axis], bi)

// binds only: the module adds them to whatever it holds, so CLEAR_BINDINGS goes first
const bindingMessages = (bindings: State['bindings']): CcMessage[] =>
  bindings.flatMap((list, index) =>
    list.map((bi) => bindMessage(index as BindingId, bi)),
  )

const settingMessage = (id: SettingParam, val: number): CcMessage =>
  paramMessage(id, 0, 0, 0, val)

const seqStepMessage = (voice: number, step: number, on: boolean): CcMessage =>
  cmd(
    on ? MidiCommands.SET_SEQ_STEP_ON : MidiCommands.SET_SEQ_STEP_OFF,
    voice * SEQ_STEP_SLOTS + step,
  )

// the settings written whole: each setting and sequence step that differs
const settingsMessages = (prev: Settings, next: Settings): CcMessage[] => [
  ...SETTING_PARAMS.filter((id) => next[id] !== prev[id]).map((id) =>
    settingMessage(id, next[id]),
  ),
  ...next.sequence.flatMap((seq, voice) =>
    seq.flatMap((on, step) =>
      Boolean(on) === Boolean(prev.sequence[voice]?.[step])
        ? []
        : [seqStepMessage(voice, step, Boolean(on))],
    ),
  ),
]

const clearBindingsMessage = (): CcMessage => cmd(MidiCommands.CLEAR_BINDINGS)

// the whole SYNC on the wire, as the firmware's native suite replays it
// against firmware main, as the native suite replays it
const buildSyncMessages = (state: State): CcMessage[] => [
  ...buildStateMessages(state),
  ...crcMessages(state, 'main'),
]

export type { CcMessage, SoundPatch }
export {
  bindingMessages,
  bindMessage,
  buildStateMessages,
  buildSyncMessages,
  clearBindingsMessage,
  crcMessages,
  instrumentMessages,
  paramMessage,
  patchMessages,
  seqStepMessage,
  settingMessage,
  settingsMessages,
  unbindMessage,
}
