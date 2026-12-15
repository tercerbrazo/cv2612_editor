// Interface self-test: the MIDI OUT patched into its own IN echoes what an update would send.
import { BOOT_SYX_MFR_BYTES } from './bootProtocol.gen.ts'
import {
  ENTER_WAIT_MS,
  enterBootloaderMsg,
  frameDelayMs,
} from './midiFlasher.ts'

export const PROBE_MFR = [0x00, 0x00, 0x00] // an id neither the firmware nor the bootloader matches
export const PROBE_FRAMES = 20
export const ECHO_WAIT_MS = 1000
// Note Off on an unused voice: proves the link before blaming SysEx
export const PROBE_NOTE = [0x8d, 0x00, 0x00]

// Same length and payload bytes as `msg`, under PROBE_MFR: an interface sees the
// same traffic, a module that is (wrongly) on the other end ignores it.
export function probeOf(msg: number[]): number[] {
  const mfr = BOOT_SYX_MFR_BYTES.length
  const extra = PROBE_MFR.length - mfr
  const payload = msg.slice(1 + mfr, msg.length - 1)
  return [0xf0, ...PROBE_MFR, ...payload.slice(0, payload.length - extra), 0xf7]
}

export const loopbackProbes = (frames: number[][]): number[][] => [
  probeOf(enterBootloaderMsg()),
  ...frames.slice(0, PROBE_FRAMES).map(probeOf),
]

export type Verdict =
  | 'ok'
  | 'no-link'
  | 'sysex-blocked'
  | 'truncated'
  | 'corrupt'

export interface LoopbackReport {
  verdict: Verdict
  sent: number
  intact: number
  truncated: number // came back shorter (prefix kept)
  altered: number // came back with other bytes
  missing: number
  cutAt: number // shortest truncated length, 0 if none
  frameLen: number
  noteBack: boolean
}

const same = (a: number[], b: number[]) =>
  a.length === b.length && a.every((v, i) => v === b[i])
// probes differ from each other from the frame index on (byte 9)
const resembles = (got: number[], sent: number[]) =>
  got.length >= 10 && same(got.slice(0, 10), sent.slice(0, 10))
const isPrefix = (got: number[], sent: number[]) =>
  got.length < sent.length &&
  same(got.slice(0, got.length - 1), sent.slice(0, got.length - 1))

export function compareLoopback(
  sent: number[][],
  got: number[][],
  noteBack: boolean,
): LoopbackReport {
  const r: LoopbackReport = {
    verdict: 'ok',
    sent: sent.length,
    intact: 0,
    truncated: 0,
    altered: 0,
    missing: 0,
    cutAt: 0,
    frameLen: sent[sent.length - 1]?.length ?? 0,
    noteBack,
  }
  const echoes = got.filter((m) => m[0] === 0xf0)
  let j = 0
  for (const s of sent) {
    const g = echoes[j]
    if (g && same(g, s)) {
      r.intact++
      j++
    } else if (g && (resembles(g, s) || isPrefix(g, s))) {
      if (isPrefix(g, s)) {
        r.truncated++
        r.cutAt = r.cutAt ? Math.min(r.cutAt, g.length) : g.length
      } else r.altered++
      j++
    } else r.missing++
  }
  r.verdict =
    r.intact === r.sent
      ? 'ok'
      : !echoes.length
        ? noteBack
          ? 'sysex-blocked'
          : 'no-link'
        : r.truncated
          ? 'truncated'
          : 'corrupt'
  return r
}

export interface MidiInputLike {
  onmidimessage: ((ev: { data: Uint8Array }) => void) | null
}
export interface MidiOutputLike {
  send(data: number[]): void
}

const realSleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms))

// Paced exactly like flashOverMidi, so a pass means the update traffic gets through.
export async function runLoopback(
  out: MidiOutputLike,
  inp: MidiInputLike,
  probes: number[][],
  // biome-ignore lint/suspicious/noEmptyBlockStatements: no listener, nothing to report
  onProgress: (done: number, total: number) => void = () => {},
  sleep: (ms: number) => Promise<void> = realSleep,
): Promise<LoopbackReport> {
  const got: number[][] = []
  let noteBack = false
  const prev = inp.onmidimessage
  inp.onmidimessage = (ev) => {
    const m = Array.from(ev.data)
    if (m[0] === 0xf0) got.push(m)
    else if (same(m, PROBE_NOTE)) noteBack = true
  }
  try {
    out.send(PROBE_NOTE)
    out.send(probes[0])
    await sleep(ENTER_WAIT_MS)
    for (let i = 1; i < probes.length; i++) {
      out.send(probes[i])
      await sleep(frameDelayMs(probes[i]))
      onProgress(i, probes.length - 1)
    }
    await sleep(ECHO_WAIT_MS)
  } finally {
    inp.onmidimessage = prev
  }
  return compareLoopback(probes, got, noteBack)
}

export function loopbackText(r: LoopbackReport): string {
  const frames = r.sent - 1
  switch (r.verdict) {
    case 'ok':
      return `Interface OK: the entry message and ${frames} firmware frames (${r.frameLen} B each) came back intact.`
    case 'no-link':
      return 'Nothing came back, not even a note: patch the interface OUT into its own IN and pick that input.'
    case 'sysex-blocked':
      return "Notes come back but no SysEx: this interface (or its driver) blocks SysEx. It can't update the module."
    case 'truncated':
      return `SysEx comes back cut at ${r.cutAt} B (frames are ${r.frameLen} B): this interface can't carry firmware frames.`
    case 'corrupt':
      return `${r.intact}/${r.sent} messages intact, ${r.altered} altered, ${r.missing} lost: an update through this interface would fail (red LED). Try another interface.`
  }
}

// Inputs with the output's name first: most USB-MIDI cables name both ports alike.
export function guessInput<T extends { id: string; name: string | null }>(
  inputs: T[],
  outputName: string | null,
): T | undefined {
  return inputs.find((i) => i.name === outputName) ?? inputs[0]
}
