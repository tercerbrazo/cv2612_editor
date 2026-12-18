// Settings CCs, from the firmware's settings_param_t. No enums: node imports this directly.
import type { SettingParamEnum } from '../enums.ts'
import { QUANTIZE_OFF } from './fwProtocol.gen.ts'
import { PlayModeEnum } from './playModes.gen.ts'
import { TRANSPOSE_CENTER, TUNING_CENTER } from './settingsLimits.gen.ts'
import {
  COMMANDS_CHANNEL,
  SETTING_PARAM_MIDI_CC as FW_SETTING_CC,
  SETTINGS_CHANNEL,
} from './settingsParams.gen.ts'

export { COMMANDS_CHANNEL, SETTINGS_CHANNEL, TRANSPOSE_CENTER, TUNING_CENTER }

type SameKeys<A, B> = [A] extends [B] ? ([B] extends [A] ? true : never) : never
// a setting the firmware adds or renames stops the typecheck until SettingParamEnum names it
export const SETTING_KEYS_MATCH_FIRMWARE: SameKeys<
  keyof typeof SettingParamEnum,
  keyof typeof FW_SETTING_CC
> = true
export const SETTING_PARAM_MIDI_CC: Readonly<
  Record<keyof typeof SettingParamEnum, number>
> = FW_SETTING_CC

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
  settingCC('PLAY_MODE', PlayModeEnum.MONO),
  settingCC('QUANTIZE', QUANTIZE_OFF),
  settingCC('TRANSPOSE', TRANSPOSE_CENTER),
  settingCC('TUNING', TUNING_CENTER),
]
