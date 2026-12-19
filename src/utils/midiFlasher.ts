// Flashing the firmware over MIDI through the CV2612 SysEx bootloader. Mirrors
// cv2612_fw bootloader/fw2syx.py; scripts/fixtures/boot-vector.* pin the bytes.

import { NOT_OWNER, ownsEditor } from '../tab-owner.ts'
import {
  BOOT_CMD_COMMIT,
  BOOT_CMD_ENTER,
  BOOT_CMD_PAGE,
  BOOT_CRC16_POLY,
  BOOT_FRAME_GAP_MIN_MS,
  BOOT_LED_DONE,
  BOOT_LED_PAGE_ODD,
  BOOT_LED_WAITING,
  BOOT_PAGE_SIZE,
  BOOT_START,
  BOOT_SYX_HDR1,
  BOOT_SYX_HDR2,
  BOOT_SYX_MFR_BYTES,
} from './bootProtocol.gen.ts'
import { parseIntelHex } from './ispFlasher.ts'
import { paceSleep } from './pace.ts'

export const BYTE_MS = 10 / 31.25 // one byte on the 31250-baud wire
// The DIN link has no flow control: never hand the interface bytes faster
// than the wire drains them, or a USB-MIDI cable's small buffer drops them.
export const PACE = 1.15
// Pause after each F7, as sysex updaters do (vendors use 40-250 ms): lets a
// slow interface drain its buffer.
export const FRAME_GAP_MS = 40
if (FRAME_GAP_MS < BOOT_FRAME_GAP_MIN_MS)
  throw new Error('FRAME_GAP_MS is below the bootloader minimum (NRWW pages)')
export const ENTER_WAIT_MS = 500 // watchdog reset (16 ms) + bootloader start

function crc16xmodem(data: ArrayLike<number>): number {
  let crc = 0
  for (let i = 0; i < data.length; i++) {
    crc ^= data[i] << 8
    for (let k = 0; k < 8; k++)
      crc =
        crc & 0x8000
          ? ((crc << 1) ^ BOOT_CRC16_POLY) & 0xffff
          : (crc << 1) & 0xffff
  }
  return crc
}

function pack7(payload: ArrayLike<number>): number[] {
  const out: number[] = []
  for (let i = 0; i < payload.length; i += 7) {
    const n = Math.min(7, payload.length - i)
    let msbs = 0
    for (let j = 0; j < n; j++) msbs |= ((payload[i + j] >> 7) & 1) << (6 - j)
    out.push(msbs)
    for (let j = 0; j < n; j++) out.push(payload[i + j] & 0x7f)
  }
  return out
}

function frame(cmd: number, index: number, data: ArrayLike<number>): number[] {
  if (data.length !== BOOT_PAGE_SIZE || index < 0 || index > 0xff)
    throw new Error(`bad frame: ${data.length} B, index ${index}`)
  const body = [BOOT_SYX_HDR1, BOOT_SYX_HDR2, cmd, index, ...Array.from(data)]
  const crc = crc16xmodem(body)
  return [
    0xf0,
    ...BOOT_SYX_MFR_BYTES,
    ...pack7([...body, crc >> 8, crc & 0xff]),
    0xf7,
  ]
}

// The app part of a flash image: below BOOT_START, trailing erased bytes dropped.
export function appImage(mem: Uint8Array): Uint8Array {
  let end = Math.min(mem.length, BOOT_START)
  while (end > 0 && mem[end - 1] === 0xff) end--
  return mem.slice(0, end)
}

// PAGE 1..N-1, then COMMIT carrying page 0 (written last: a cut upload never boots).
function imageToFrames(image: Uint8Array): number[][] {
  if (image.length > BOOT_START)
    throw new Error(
      `image is ${image.length} B, app area ends at ${BOOT_START} B`,
    )
  const n = Math.max(2, Math.ceil(image.length / BOOT_PAGE_SIZE))
  const padded = new Uint8Array(n * BOOT_PAGE_SIZE).fill(0xff)
  padded.set(image)
  const page = (i: number) =>
    padded.subarray(i * BOOT_PAGE_SIZE, (i + 1) * BOOT_PAGE_SIZE)
  const frames: number[][] = []
  for (let i = 1; i < n; i++) frames.push(frame(BOOT_CMD_PAGE, i, page(i)))
  frames.push(frame(BOOT_CMD_COMMIT, n, page(0)))
  return frames
}

// Accepts the app-only hex or the factory hex (app + bootloader).
export function hexToFrames(hexText: string): number[][] {
  const { mem, len } = parseIntelHex(hexText)
  if (len === 0) throw new Error('no data in the firmware hex')
  return memToFrames(mem)
}

export const memToFrames = (mem: Uint8Array): number[][] =>
  imageToFrames(appImage(mem))

export const frameDelayMs = (frame: number[]): number =>
  frame.length * BYTE_MS * PACE + FRAME_GAP_MS

export const estimateSeconds = (frames: number[][]): number =>
  (ENTER_WAIT_MS + frames.reduce((s, f) => s + frameDelayMs(f), 0)) / 1000

// The app jumps to the bootloader on exactly this SysEx (fixture boot-enter.syx).
export const enterBootloaderMsg = (): number[] => [
  0xf0,
  ...BOOT_SYX_MFR_BYTES,
  ...pack7([BOOT_SYX_HDR1, BOOT_SYX_HDR2, BOOT_CMD_ENTER]),
  0xf7,
]

interface MidiSink {
  send(data: number[]): void
}

interface MidiFlashResult {
  frames: number
  bytes: number
  seconds: number
}

// One-way: the module cannot answer, its LED is the only feedback
// (blue waiting, cyan/blue per page, red = rejected, green = committed).
export async function flashOverMidi(
  out: MidiSink,
  frames: number[][],
  onProgress: (done: number, total: number) => void,
  sleep: (ms: number) => Promise<void> = paceSleep,
): Promise<MidiFlashResult> {
  const t0 = performance.now()
  await enterBootloader(out, sleep)
  const r = await sendFrames(out, frames, onProgress, sleep)
  return { ...r, seconds: (performance.now() - t0) / 1000 }
}

// A module already in the bootloader ignores this message, so it is always safe to send.
export async function enterBootloader(
  out: MidiSink,
  sleep: (ms: number) => Promise<void> = paceSleep,
) {
  out.send(enterBootloaderMsg())
  await sleep(ENTER_WAIT_MS)
}

export async function sendFrames(
  out: MidiSink,
  frames: number[][],
  onProgress: (done: number, total: number) => void,
  sleep: (ms: number) => Promise<void> = paceSleep,
): Promise<MidiFlashResult> {
  const t0 = performance.now()
  let bytes = 0
  for (let i = 0; i < frames.length; i++) {
    out.send(frames[i])
    bytes += frames[i].length
    await sleep(frameDelayMs(frames[i]))
    onProgress(i + 1, frames.length)
  }
  return {
    frames: frames.length,
    bytes,
    seconds: (performance.now() - t0) / 1000,
  }
}

// The bootloader's LED code (bits R/G/B) after `done` of `total` frames: midi_boot.c
// shows PAGE_ODD when the next expected page index (done + 1) is odd.
export function expectedLed(done: number, total: number): number {
  if (total > 0 && done >= total) return BOOT_LED_DONE
  return done > 0 && (done + 1) & 1 ? BOOT_LED_PAGE_ODD : BOOT_LED_WAITING
}

// SysEx needs its own permission; the editor's normal access is CC-only.
export async function openSysexOutput(outputId: string): Promise<MidiSink> {
  if (!outputId) throw new Error('pick a MIDI output first')
  if (!ownsEditor()) throw new Error(NOT_OWNER)
  const ma = await navigator.requestMIDIAccess({ sysex: true })
  const out = ma.outputs.get(outputId)
  if (!out || out.state !== 'connected')
    throw new Error('selected MIDI output is not connected')
  return out
}
