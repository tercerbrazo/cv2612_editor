// Settings CCs (MIDI channel 15, 0-based 14). No enums: node imports this directly.
import type { SettingParamEnum } from '../enums.ts'
import { TRANSPOSE_CENTER, TUNING_CENTER } from './settingsLimits.gen.ts'

// the module listens for settings and commands on these channels (firmware module.h)
export const SETTINGS_CHANNEL = 14 // 0-based
export const COMMANDS_CHANNEL = 15 // 0-based
export { TRANSPOSE_CENTER, TUNING_CENTER }

export const SETTING_PARAM_MIDI_CC: Record<
  keyof typeof SettingParamEnum,
  number
> = {
  PLAY_MODE: 20,
  LED_BRIGHTNESS: 21,
  TRANSPOSE: 22,
  TUNING: 23,
  MIDI_RECEIVE_CHANNEL: 24,
  SEQ_STEPS: 25,
  PORTAMENTO: 26,
  VELOCITY_SENSITIVITY: 27,
  PITCH_BEND_UP: 28,
  PITCH_BEND_DOWN: 29,
  MODULATION_MODE_X: 30,
  MODULATION_MODE_Y: 31,
  MODULATION_MODE_Z: 32,
  QUANTIZE: 34, // 33 was never assigned; 34 is what both sides ship
}

export const settingCC = (
  key: keyof typeof SettingParamEnum,
  value: number,
): [number, number, number] => [
  SETTINGS_CHANNEL,
  SETTING_PARAM_MIDI_CC[key],
  value,
]

// MONO, quantize off, transpose and tuning centered: pitch = the MIDI note alone
export const cleanStateCCs = (): [number, number, number][] => [
  settingCC('PLAY_MODE', 0),
  settingCC('QUANTIZE', 0),
  settingCC('TRANSPOSE', TRANSPOSE_CENTER),
  settingCC('TUNING', TUNING_CENTER),
]
