// One channel_t (firmware src/types.h), the bytes the patch CRC and the instrument bank are made of.
// Inverse: decodePatchChannel in monitor/frames.ts.
import { CHANNEL_T_BYTES } from './fwProtocol.gen.ts'

export const CHANNEL_T_LEN = CHANNEL_T_BYTES

type ChannelFields = Record<'al' | 'fb' | 'fms' | 'ams', number> & {
  operators: readonly Record<
    | 'mul'
    | 'det'
    | 'tl'
    | 'ar'
    | 'rs'
    | 'd1'
    | 'am'
    | 'd2'
    | 'rr'
    | 'sl'
    | 'ssg',
    number
  >[]
}

export function encodeChannel(ch: ChannelFields, lr: number): number[] {
  const out = [
    (ch.al & 7) | ((ch.fb & 7) << 3),
    (ch.fms & 7) | ((ch.ams & 3) << 4) | ((lr & 3) << 6),
  ]
  for (const op of ch.operators)
    out.push(
      (op.mul & 15) | ((op.det & 7) << 4),
      op.tl & 0x7f,
      (op.ar & 31) | ((op.rs & 3) << 6),
      (op.d1 & 31) | (((op.ssg >> 3) & 1) << 6) | ((op.am & 1) << 7),
      (op.d2 & 31) | ((op.ssg & 7) << 5),
      (op.rr & 15) | ((op.sl & 15) << 4),
    )
  if (out.length !== CHANNEL_T_LEN)
    throw new Error(
      `channel encodes to ${out.length} B, channel_t is ${CHANNEL_T_LEN}`,
    )
  return out
}
