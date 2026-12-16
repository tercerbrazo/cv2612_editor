// Instrument preview on Nuked OPN2 (vendor/nuked-opn2, LGPL-2.1) built to WebAssembly.
// Pure: takes the wasm exports, so Node tests run the same code the browser does.
import { GLIDE_TICK_MS, GlideVoices } from './glide.ts'
import {
  channelWrites,
  keyWrite,
  levelGain,
  makeChip,
  midiToHz,
  momentaryMax,
  type Opn2Stream,
  pitchWrites,
  renderSound,
  YM_CLOCK_HZ,
  YM_SAMPLE_RATE,
  ymPitch,
} from './ym2612.js'

export { YM_CLOCK_HZ, YM_SAMPLE_RATE, ymPitch }

// the ▶ phrase: C3 D3 E3, each re-keyed, the last held; the envelope view is drawn for the first
export const PREVIEW_NOTES = [48, 50, 52] as const
export const PREVIEW_NOTE = PREVIEW_NOTES[0]
export const PREVIEW_STEP_S = 0.4
const PREVIEW_HOLD_S = 1.5
const PREVIEW_TAIL_S = 1.5
export const PREVIEW_PHRASE_S =
  (PREVIEW_NOTES.length - 1) * PREVIEW_STEP_S + PREVIEW_HOLD_S + PREVIEW_TAIL_S
const REKEY_GAP_S = 0.03 // key off this long before the next note, so each one attacks again

export type Opn2 = Opn2Stream & {
  opn2_write(port: number, reg: number, val: number): void
  opn2_render(frames: number): void
}

// readonly: takes valtio snapshots as well as plain instruments
type PreviewInstrument = Readonly<
  Pick<Instrument, 'al' | 'fb' | 'ams' | 'fms'>
> & {
  readonly operators: readonly Readonly<Instrument['operators'][number]>[]
}

// channel 1 registers, in the editor's operator order (op0=S1, op1=S3, op2=S2, op3=S4 = 0x30/34/38/3C)
export function instrumentWrites(
  inst: PreviewInstrument,
): [reg: number, val: number][] {
  return channelWrites(inst, 0).map(([, reg, val]) => [reg, val])
}

// One note held for gateS then released for tailS, as samples at YM_SAMPLE_RATE in [-1, 1].
export function renderNote(
  opn2: Opn2,
  inst: PreviewInstrument,
  note = PREVIEW_NOTE,
  gateS = 2,
  tailS = 1.5,
): Float32Array<ArrayBuffer> {
  const { fnum, block } = ymPitch(midiToHz(note))
  const out = renderSound(
    makeChip(opn2),
    {
      writes: [
        ...channelWrites(inst, 0),
        ...pitchWrites(0, fnum, block),
        keyWrite(0, true),
      ],
      at: [[gateS, [keyWrite(0, false)]]],
    },
    gateS + tailS,
  )
  // several carriers clip like the chip's DAC does
  for (let i = 0; i < out.length; i++)
    out[i] = Math.max(-1, Math.min(1, out[i]))
  return out as Float32Array<ArrayBuffer>
}

type Timed = [number, ReturnType<typeof channelWrites>]

// The pitch writes of channel 0 while it slides, every GLIDE_TICK_MS from fromS until it lands or untilS.
function slide(glides: GlideVoices, fromS: number, untilS: number): Timed[] {
  const out: Timed[] = []
  for (
    let ms = fromS * 1000 + GLIDE_TICK_MS;
    glides.gliding().length && ms < untilS * 1000;
    ms += GLIDE_TICK_MS
  )
    out.push([ms / 1000, notePitch(glides.at(0, ms) as number)])
  return out
}

const notePitch = (note: number) => {
  const { fnum, block } = ymPitch(midiToHz(note))
  return pitchWrites(0, fnum, block)
}

// The ▶ phrase, levelled to TARGET_LUFS so every instrument previews at the same loudness.
// glide: the module's portamento setting; each note slides from the last as on the module.
export function renderPreview(
  opn2: Opn2,
  inst: PreviewInstrument,
  holdS = PREVIEW_HOLD_S,
  tailS = PREVIEW_TAIL_S,
  glide = 0,
): Float32Array<ArrayBuffer> {
  const [first, ...rest] = PREVIEW_NOTES
  const offS = rest.length * PREVIEW_STEP_S + holdS
  const glides = new GlideVoices()
  glides.strike(0, first, glide, 0)
  const at: Timed[] = rest.flatMap((note, k) => {
    const t = (k + 1) * PREVIEW_STEP_S
    const from = glides.strike(0, note, glide, t * 1000)
    const next =
      k + 1 < rest.length ? t + PREVIEW_STEP_S - REKEY_GAP_S : offS + tailS
    return [
      [t - REKEY_GAP_S, [keyWrite(0, false)]],
      [t, [...notePitch(from), keyWrite(0, true)]],
      ...slide(glides, t, next),
    ] as Timed[]
  })
  at.push([offS, [keyWrite(0, false)]])
  const out = renderSound(
    makeChip(opn2),
    {
      writes: [
        ...channelWrites(inst, 0),
        ...notePitch(first),
        keyWrite(0, true),
      ],
      at,
    },
    offS + tailS,
  )
  const gain = levelGain(momentaryMax(out, YM_SAMPLE_RATE))
  for (let i = 0; i < out.length; i++)
    out[i] = Math.max(-1, Math.min(1, out[i] * gain))
  return out as Float32Array<ArrayBuffer>
}
