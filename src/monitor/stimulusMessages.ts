// What the Monitor's stimuli send, and the same CCs back at the editor's values.
import { SettingParamEnum } from '../enums.ts'
import { followMessage } from '../utils/follow.ts'
import { SCENE_IDS } from '../utils/moduleIds.ts'
import { isOperatorParam } from '../utils/paramsHelpers.ts'
import { CONCERT_MUL } from '../utils/pitchModel.ts'
import { cleanStateCCs, SETTING_PARAM_MIDI_CC } from '../utils/settingsCC.ts'
import {
  type CcMessage,
  paramMessage,
  settingMessage,
} from '../utils/syncMessages.ts'

// one pure sine on scene A, voice 1: AL=7 with only op 1 audible, FB=0, MUL=CONCERT_MUL, flat envelope
const SINE_CELL: [Param, OperatorId, number][] = [
  ['al', 0, 7],
  ['fb', 0, 0],
  ['ams', 0, 0],
  ['fms', 0, 0],
  ['lr', 0, 3],
  ['ar', 0, 31],
  ['d1', 0, 0],
  ['sl', 0, 0],
  ['d2', 0, 0],
  ['rr', 0, 15],
  ['tl', 0, 0],
  ['mul', 0, CONCERT_MUL],
  ['det', 0, 0],
  ['rs', 0, 0],
  ['am', 0, 0],
  ['ssg', 0, 0],
  ['tl', 1, 127],
  ['tl', 2, 127],
  ['tl', 3, 127],
]
const LFO_OFF = 0
const SINE_SCENE = 0

const cellValue = (patch: Patch, id: Param, op: OperatorId): number => {
  const ch = patch.scenes[SINE_SCENE].channels[0]
  if (id === 'lr') return patch.routing[0]
  return isOperatorParam(id) ? ch.operators[op][id] : ch[id as ChannelParam]
}

// the LFO of every scene off (a patch edit, as CC5 also is on current firmware), W on scene A
export const sineMessages = (settings: Settings): CcMessage[] => [
  ...SINE_CELL.map(([id, op, v]) => paramMessage(id, SINE_SCENE, 0, op, v)),
  ...SCENE_IDS.map((sid) => paramMessage('lfo', sid, 0, 0, LFO_OFF)),
  followMessage(SINE_SCENE, settings.rc),
]

// W excluded: who holds it after depends on Live
export const sineRestoreMessages = (patch: Patch): CcMessage[] => [
  ...SINE_CELL.map(([id, op]) =>
    paramMessage(id, SINE_SCENE, 0, op, cellValue(patch, id, op)),
  ),
  ...SCENE_IDS.map((sid) =>
    paramMessage('lfo', sid, 0, 0, patch.scenes[sid].lfo),
  ),
]

const SETTING_BY_CC = new Map(
  (Object.keys(SETTING_PARAM_MIDI_CC) as (keyof typeof SettingParamEnum)[]).map(
    (k) => [SETTING_PARAM_MIDI_CC[k], SettingParamEnum[k]],
  ),
)

// an unknown CC maps to no setting, and settingMessage refuses it
export const cleanStateRestoreMessages = (settings: Settings): CcMessage[] =>
  cleanStateCCs().map(([, cc]) => {
    const id = SETTING_BY_CC.get(cc) as SettingParam
    return settingMessage(id, settings[id])
  })
