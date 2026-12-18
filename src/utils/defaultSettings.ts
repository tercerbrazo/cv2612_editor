// The editor's settings for a fresh module: the firmware's DEFAULT_SETTINGS, seen from here.
// Pure, so the factory-reset stream can be generated in node and replayed on the firmware.
import { SettingParamEnum } from '../enums.ts'
import {
  DEFAULT_SEQUENCE,
  DEFAULT_SETTINGS,
  SEQ_STEP_SLOTS,
} from './fwProtocol.gen.ts'

// staircase: voice v on step v; the firmware's DEFAULT_SETTINGS and the browser's Set SEQ
export const ONE_VOICE_PER_STEP = {
  sequence: DEFAULT_SEQUENCE.map((mask) =>
    Array.from({ length: SEQ_STEP_SLOTS }, (_, j) => (mask >> j) & 1),
  ),
  stp: DEFAULT_SETTINGS.SEQ_STEPS,
}
export const initialSequence = ONE_VOICE_PER_STEP.sequence

// a fresh editor and a fresh module must agree, or the very first CRC check reads as a mismatch
export const initialSettings = {
  ...(Object.fromEntries(
    Object.entries(SettingParamEnum).map(([key, id]) => [
      id,
      DEFAULT_SETTINGS[key as keyof typeof SettingParamEnum],
    ]),
  ) as Record<SettingParam, number>),
  sequence: initialSequence,
}
