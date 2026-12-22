// The scene, voice and operator indexes, counted by the firmware.
import {
  CHANNELS_COUNT,
  MOD_AXES,
  OPERATORS_COUNT,
  PATCHES_COUNT,
} from './fwProtocol.gen.ts'

type Below<N extends number, A extends number[] = []> = A['length'] extends N
  ? A[number]
  : Below<N, [...A, A['length']]>
type Same<A, B> = [A] extends [B] ? ([B] extends [A] ? true : never) : never
// a firmware count that changes stops the typecheck until types.d.ts follows
export const IDS_MATCH_FIRMWARE: [
  Same<SceneId, Below<typeof PATCHES_COUNT>>,
  Same<ChannelId, Below<typeof CHANNELS_COUNT>>,
  Same<OperatorId, Below<typeof OPERATORS_COUNT>>,
] = [true, true, true]

const ids = <T extends number>(n: number): readonly T[] =>
  Array.from({ length: n }, (_, i) => i as T)

export const SCENE_IDS = ids<SceneId>(PATCHES_COUNT)
export const CHANNEL_IDS = ids<ChannelId>(CHANNELS_COUNT)
export const OPERATOR_IDS = ids<OperatorId>(OPERATORS_COUNT)

export const BINDING_IDS_MATCH_FIRMWARE: Same<
  BindingId,
  Below<typeof MOD_AXES>
> = true
export const BINDING_IDS = ids<BindingId>(MOD_AXES)

// a voice on both outputs: every new patch, and the factory bank's instruments
export const ROUTING_BOTH: Routing = 0b11
