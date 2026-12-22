import { MidiChannelEnum } from './utils/fwEnums.gen.ts'
import { MidiCommands } from './utils/midiCommands.gen.ts'
import { PlayModeEnum } from './utils/playModes.gen.ts'
import {
  COMMANDS_CHANNEL,
  SETTINGS_CHANNEL,
  TRANSPOSE_CENTER,
  TUNING_CENTER,
} from './utils/settingsCC.ts'

// only enums
enum SettingParamEnum {
  PLAY_MODE = 'pm',
  LED_BRIGHTNESS = 'lb',
  TRANSPOSE = 'tr',
  TUNING = 'tu',
  MIDI_RECEIVE_CHANNEL = 'rc',
  SEQ_STEPS = 'stp',
  PORTAMENTO = 'portamento',
  VELOCITY_SENSITIVITY = 'vs',
  PITCH_BEND_UP = 'pbu',
  PITCH_BEND_DOWN = 'pbd',
  MODULATION_MODE_X = 'mmx',
  MODULATION_MODE_Y = 'mmy',
  MODULATION_MODE_Z = 'mmz',
  QUANTIZE = 'qz',
  SPREAD = 'sp',
  LFO_SYNC = 'lfs',
  RESTRIKE = 'rstk',
}

enum SceneParamEnum {
  LFO = 'lfo',
}

enum ChannelParamEnum {
  AL = 'al',
  FB = 'fb',
  AMS = 'ams',
  FMS = 'fms',
}

enum OperatorParamEnum {
  AR = 'ar',
  D1 = 'd1',
  SL = 'sl',
  D2 = 'd2',
  RR = 'rr',
  TL = 'tl',
  MUL = 'mul',
  DET = 'det',
  RS = 'rs',
  AM = 'am',
}

// every channel / operator param, typed as the string ids the state paths carry
const CHANNEL_PARAMS: readonly `${ChannelParamEnum}`[] =
  Object.values(ChannelParamEnum)
const OPERATOR_PARAMS: readonly `${OperatorParamEnum}`[] =
  Object.values(OperatorParamEnum)

export {
  CHANNEL_PARAMS,
  ChannelParamEnum,
  COMMANDS_CHANNEL,
  MidiChannelEnum,
  MidiCommands,
  OPERATOR_PARAMS,
  OperatorParamEnum,
  PlayModeEnum,
  SceneParamEnum,
  SETTINGS_CHANNEL,
  SettingParamEnum,
  TRANSPOSE_CENTER,
  TUNING_CENTER,
}
