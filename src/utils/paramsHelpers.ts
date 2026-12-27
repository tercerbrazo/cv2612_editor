import {
  ChannelParamEnum,
  COMMANDS_CHANNEL,
  MidiChannelEnum,
  OperatorParamEnum,
  PlayModeEnum,
  SceneParamEnum,
  SETTINGS_CHANNEL,
  SettingParamEnum,
} from '../enums.ts'
import {
  CHANNELS_COUNT,
  OP_PARAM_COUNT,
  OPERATORS_COUNT,
  PARAM_BITS,
  PARAM_CC_OFFSET,
  PARAM_INDEX_HI,
  PARAM_NAMES,
} from './fwProtocol.gen.ts'
import { MOD_MODE_MENU, MOD_MODE_NAMES } from './modModes.ts'
import { MORPH_OPTS_VALID } from './morphOptions.gen.ts'
import { isMorphOptsValid, morphOptsLabel } from './morphOptions.ts'
import { SETTING_PARAM_MIDI_CC } from './settingsCC.ts'
import {
  AXIS_MODE_MAX,
  MIDI_CHANNEL_MAX,
  MIDI_DATA_MAX,
  PLAY_MODE_MAX,
  QUANTIZE_MAX,
  SEQ_STEPS_MAX,
  SPREAD_MAX,
  TRANSPOSE_MAX,
  TRANSPOSE_MIN,
  TUNING_MAX,
  TUNING_MIN,
} from './settingsLimits.gen.ts'

const PARAM_INDEXES = PARAM_NAMES

// getParamBindingIndex stays below this: the last operator of the last index
export const BINDING_INDEX_COUNT =
  PARAM_INDEXES.length + OP_PARAM_COUNT * (OPERATORS_COUNT - 1)

const isSettingParam = (id: Param): id is SettingParam => {
  const keys: string[] = Object.values(SettingParamEnum)
  return keys.includes(id)
}

const isSceneParam = (id: Param): id is SceneParam => {
  const keys: string[] = Object.values(SceneParamEnum)
  return keys.includes(id)
}

const isChannelParam = (id: Param): id is ChannelParam => {
  const keys: string[] = Object.values(ChannelParamEnum)
  return keys.includes(id)
}

const isOperatorParam = (id: Param): id is OperatorParam => {
  const keys: string[] = Object.values(OperatorParamEnum)
  return keys.includes(id)
}

const paramTitle: Record<Param, string> = {
  pm: 'Play Mode',
  lb: 'LED Brightness',
  tr: 'Transpose',
  tu: 'Tuning',
  rc: 'MIDI Receive Channel',
  stp: 'SEQ Steps',
  vs: 'Velocity Sensitivity',
  portamento: 'Portamento',
  pbu: 'Pitch Bend Up',
  pbd: 'Pitch Bend Down',
  mmx: 'X Axis Mode',
  mmy: 'Y Axis Mode',
  mmz: 'Z Axis Mode',
  qz: 'Quantize',
  sp: 'Spread (cents)',
  mopt: 'Morph',
  lfo: 'Low Frequency Oscillator',
  lr: 'Stereo Mode',
  ams: 'Tremolo (ams)',
  fms: 'Vibrato (fms)',
  al: 'Algorithm',
  fb: 'Feedback (op1)',
  ar: 'Attack Rate (angle)',
  d1: 'Decay1 Rate (angle)',
  sl: 'Sustain Level (attenuation)',
  d2: 'Decay2 Rate (angle)',
  rr: 'Release Rate (angle)',
  tl: 'Total Level (attenuation)',
  mul: 'Multiplier',
  det: 'Detune',
  rs: 'Rate Scaling',
  am: 'Amplitude Modulation',
}

const paramBitness = PARAM_BITS

type ParamOption = { label: string; value: number }

// the module reads CCs on these as settings and commands, not as performance
const RESERVED_RECEIVE_CHANNELS: readonly number[] = [
  SETTINGS_CHANNEL,
  COMMANDS_CHANNEL,
]

const receiveChannelOptions = (current: number): ParamOption[] =>
  Object.entries(MidiChannelEnum)
    .filter(([k]) => Number.isNaN(Number(k)))
    .map(([label, value]) => ({ label, value: value as number }))
    .filter(
      ({ value }) =>
        !RESERVED_RECEIVE_CHANNELS.includes(value) || value === current,
    )
    .map((o) =>
      RESERVED_RECEIVE_CHANNELS.includes(o.value)
        ? { ...o, label: `${o.label} (reserved: pick another)` }
        : o,
    )

const getParamOptions = (id: Param, current = -1): ParamOption[] => {
  const playmodeOptions: Record<PlayModeEnum, string> = {
    [PlayModeEnum.MONO]: '🔴 MONO',
    [PlayModeEnum.DUO]: '🟠 DUO',
    [PlayModeEnum.TRIO]: '🟡 TRIO',
    [PlayModeEnum.CHORD]: '🟢 CHORD',
    [PlayModeEnum.SEQ]: '🔵 SEQ',
    [PlayModeEnum.RAND]: '🟣 RAND',
    [PlayModeEnum.POLY]: '⚪ POLY',
  }

  // CV quantizer scales, indexed by the value sent to the module.
  // The module clamps anything above the last entry.
  const quantizeOptions = [
    'Off',
    'Chromatic',
    'Major',
    'Natural minor',
    'Harmonic minor',
    'Dorian',
    'Pentatonic major',
    'Pentatonic minor',
  ]

  switch (id) {
    case 'pm':
      return Object.values(playmodeOptions).map((label, value) => ({
        label,
        value,
      }))
    case 'rc':
      return receiveChannelOptions(current)
    case 'qz':
      return quantizeOptions.map((label, value) => ({ label, value }))
    case 'mopt':
      return MORPH_OPTS_VALID.map((value) => ({
        label: morphOptsLabel(value, 'en'), // option labels here are English, like the other settings'
        value,
      }))
    case 'mmx':
    case 'mmy':
    case 'mmz':
      return MOD_MODE_MENU.map((value) => ({
        label: MOD_MODE_NAMES[value],
        value,
      }))
    default:
      return []
  }
}

const settingKey = (id: SettingParam) => {
  return (
    Object.keys(SettingParamEnum) as (keyof typeof SettingParamEnum)[]
  ).find((k) => SettingParamEnum[k] === id) as keyof typeof SettingParamEnum
}

/*
 * This is how Module parameters are mapped to Midi channel/control_change
 * This needs to be mimicked in the module firmware.
 *
 * */
const getParamMidiCc = (
  id: Param,
  sid: SceneId,
  cid: ChannelId,
  op: OperatorId,
): { ch: number; cc: number } => {
  if (isSettingParam(id)) {
    const key = settingKey(id)
    return { ch: SETTINGS_CHANNEL, cc: SETTING_PARAM_MIDI_CC[key] }
  }

  const ch = cid + (sid < 2 ? 0 : CHANNELS_COUNT)
  const scene_offset = sid === 0 || sid === 2 ? 0 : PARAM_INDEX_HI
  const offset = PARAM_CC_OFFSET + scene_offset

  const index = PARAM_INDEXES.indexOf(id)
  if (index < 0) throw new Error(`no CC for parameter ${id}`)

  return {
    ch,
    cc: offset + index + op * OP_PARAM_COUNT,
  }
}

/*
 * Binding index defines how a parameter can be bound to a modulator.
 * There is a maximum of 64 parameters that can be bound and
 * depending on the action wanted (binding/unbinding)
 * the corresponding CC value will be shifted by 64.
 * Example:
 *   if LFO binding index is `0`, then:
 *    * to unbind, send CC value 0
 *    * to bind, send CC value 64 (64+0)
 * This needs to be mimicked in the module firmware.
 *
 * */
const getParamBindingIndex = (
  id: Param,
  op: OperatorId,
): number | undefined => {
  if (isSettingParam(id) || id === 'lr' || id === 'am' || id === 'rs') {
    return undefined
  }
  const index = PARAM_INDEXES.indexOf(id)
  return index + OP_PARAM_COUNT * op
}

const paramMax = Object.fromEntries(
  Object.entries(paramBitness).map(([k, b]) => [k, 2 ** b - 1]),
) as typeof paramBitness

// the module takes 0..127 semitones; past two octaves a bend is no longer playable
// tr/tu: the module clamps to these (clamp_settings), so a wider control could never verify
const settingMax: Partial<Record<SettingParam, number>> = {
  pbu: 24,
  pbd: 24,
  tr: TRANSPOSE_MAX,
  tu: TUNING_MAX,
  stp: SEQ_STEPS_MAX,
  pm: PLAY_MODE_MAX,
  rc: MIDI_CHANNEL_MAX,
  mmx: AXIS_MODE_MAX,
  mmy: AXIS_MODE_MAX,
  mmz: AXIS_MODE_MAX,
  qz: QUANTIZE_MAX,
  sp: SPREAD_MAX,
  mopt: Math.max(...MORPH_OPTS_VALID),
}
const settingMin: Partial<Record<SettingParam, number>> = {
  tr: TRANSPOSE_MIN,
  tu: TUNING_MIN,
}

// the module refuses these out of range (keeps the value, loads the default) instead of clamping
const ENUM_SETTINGS: readonly SettingParam[] = [
  'pm',
  'rc',
  'mmx',
  'mmy',
  'mmz',
  'mopt',
]

const getParamMeta = (id: Param): ParamMeta => {
  if (!(id in paramTitle)) throw new Error(`unknown parameter ${id}`)
  const bits = isSettingParam(id) ? 7 : paramBitness[id]
  const title = paramTitle[id]
  const max = isSettingParam(id)
    ? (settingMax[id] ?? MIDI_DATA_MAX)
    : paramMax[id]
  const min = isSettingParam(id) ? (settingMin[id] ?? 0) : 0

  return {
    title,
    min,
    max,
    bits,
  }
}

// a value the parameter can hold: what every way in (file, link, saved state) is checked against
// a value the setting's menu offers on its own: a reserved receive channel only shows while current
const isOfferedSetting = (id: SettingParam, v: number): boolean =>
  getParamOptions(id).some((o) => o.value === v)

// settings whose valid values are not a range
const settingValid: Partial<Record<SettingParam, (v: number) => boolean>> = {
  mopt: isMorphOptsValid,
}

const isParamValue = (id: Param, v: unknown): v is number => {
  const { min, max } = getParamMeta(id)
  if (!Number.isInteger(v) || (v as number) < min || (v as number) > max)
    return false
  return !isSettingParam(id) || (settingValid[id]?.(v as number) ?? true)
}

// a parameter of the sound (an instrument's, a scene's or a voice's routing), not a module setting
const isSoundParam = (k: string): k is Param => k in paramBitness

const clampParam = (id: Param, v: number) => {
  const { min, max } = getParamMeta(id)
  return v < min ? min : v > max ? max : v
}

export {
  clampParam,
  ENUM_SETTINGS,
  getParamBindingIndex,
  getParamMeta,
  getParamMidiCc,
  getParamOptions,
  isChannelParam,
  isOfferedSetting,
  isOperatorParam,
  isParamValue,
  isSceneParam,
  isSettingParam,
  isSoundParam,
  RESERVED_RECEIVE_CHANNELS,
}
