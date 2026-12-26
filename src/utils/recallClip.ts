// DAW recall: a type-0 Standard MIDI File of the param CCs that load a sound into the module.
// No settings, bindings, CRC or SAVE_STATE: the patch stored in the module stays.
import { downloadBlob, fileName } from './download.ts'
import { CHANNEL_IDS, ROUTING_BOTH, SCENE_IDS } from './moduleIds.ts'
import {
  type CcMessage,
  instrumentMessages,
  paramMessage,
  patchMessages,
  type SoundPatch,
} from './syncMessages.ts'

export const RECALL_PPQ = 480
export const RECALL_TEMPO_US = 500_000 // 120 bpm: 1 tick = 1.04 ms
// 2.08 ms per 3-byte CC at 120 bpm: 46 % of the DIN wire (3125 B/s)
export const RECALL_TICKS_PER_MESSAGE = 2
export const RECALL_BAR_TICKS = 4 * RECALL_PPQ

export const patchRecallMessages = (patch: SoundPatch): CcMessage[] =>
  patchMessages(patch)

// what the module's own instrument dial loads into a scene, in all four: the sound on every voice, both outputs
export const instrumentRecallMessages = (inst: Instrument): CcMessage[] => [
  ...CHANNEL_IDS.map((cid) => paramMessage('lr', 0, cid, 0, ROUTING_BOTH)),
  ...SCENE_IDS.flatMap((sid) =>
    CHANNEL_IDS.flatMap((cid) => instrumentMessages(sid, cid, inst)),
  ),
]

export const vlq = (n: number): number[] => {
  if (!Number.isInteger(n) || n < 0 || n > 0x0fffffff)
    throw new Error(`delta time out of range: ${n}`)
  const out = [n & 0x7f]
  for (let v = n >>> 7; v > 0; v >>>= 7) out.unshift((v & 0x7f) | 0x80)
  return out
}

const u32 = (n: number) => [
  n >>> 24,
  (n >>> 16) & 0xff,
  (n >>> 8) & 0xff,
  n & 0xff,
]

const meta = (type: number, data: number[]) => [
  0xff,
  type,
  ...vlq(data.length),
  ...data,
]

// the clip ends on the first bar line after its last CC, so it snaps to the DAW's grid
export const recallClipTicks = (messages: number): number =>
  Math.max(
    1,
    Math.ceil((messages * RECALL_TICKS_PER_MESSAGE) / RECALL_BAR_TICKS),
  ) * RECALL_BAR_TICKS

export const encodeRecallClip = (
  messages: CcMessage[],
  name: string,
): Uint8Array<ArrayBuffer> => {
  const track: number[] = [
    0,
    ...meta(0x03, [...new TextEncoder().encode(name)]),
    0,
    ...meta(0x51, [
      RECALL_TEMPO_US >>> 16,
      (RECALL_TEMPO_US >>> 8) & 0xff,
      RECALL_TEMPO_US & 0xff,
    ]),
    0,
    ...meta(0x58, [4, 2, 24, 8]),
  ]
  messages.forEach(([ch, cc, val], i) => {
    track.push(...vlq(i ? RECALL_TICKS_PER_MESSAGE : 0), 0xb0 | ch, cc, val)
  })
  const last = messages.length
    ? (messages.length - 1) * RECALL_TICKS_PER_MESSAGE
    : 0
  track.push(...vlq(recallClipTicks(messages.length) - last), ...meta(0x2f, []))
  return Uint8Array.from([
    ...[0x4d, 0x54, 0x68, 0x64], // MThd
    ...u32(6),
    0,
    0, // format 0
    0,
    1, // one track
    RECALL_PPQ >>> 8,
    RECALL_PPQ & 0xff,
    ...[0x4d, 0x54, 0x72, 0x6b], // MTrk
    ...u32(track.length),
    ...track,
  ])
}

export const recallFileName = (name: string, fallback: string) =>
  `${fileName(name, fallback)} (DAW recall).mid`

export const downloadRecallClip = (
  messages: CcMessage[],
  name: string,
  fallback: string,
) =>
  downloadBlob(
    new Blob([encodeRecallClip(messages, name)], { type: 'audio/midi' }),
    recallFileName(name, fallback),
  )
