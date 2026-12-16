// Follow: selecting a cell parks the module's W on that cell's scene over CC1.
import { MidiChannelEnum } from '../enums.ts'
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
