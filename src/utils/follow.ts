// Live: selecting a cell parks the module's W on that cell's scene over CC1.
import { COMMANDS_CHANNEL, MidiChannelEnum, MidiCommands } from '../enums.ts'
import { MOD_W_CC, SCENE_W_CC } from './morphScenes.gen.ts'

// [midi channel, cc number, value], as MidiIO.sendCC takes them; an OMNI module hears any channel
export const followMessage = (
  sid: number,
  rc: number,
): [number, number, number] => [
  rc === MidiChannelEnum.OMNI ? MidiChannelEnum.CH1 : rc,
  MOD_W_CC,
  SCENE_W_CC[sid],
]

// Live off: the module drops the CC1 hold and W glides back to its knob
export const releaseMessage = (): [number, number, number] => [
  COMMANDS_CHANNEL,
  MidiCommands.RELEASE_W,
  0,
]
