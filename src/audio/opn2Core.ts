// Instrument preview on Nuked OPN2 (vendor/nuked-opn2, LGPL-2.1) built to WebAssembly.
// Pure: takes the wasm exports, so Node tests run the same code the browser does.
import {
  channelWrites,
  keyWrite,
  makeChip,
  midiToHz,
  type Opn2Stream,
  pitchWrites,
  renderSound,
  YM_CLOCK_HZ,
  YM_SAMPLE_RATE,
  ymPitch,
} from './ym2612.js'

export { YM_CLOCK_HZ, YM_SAMPLE_RATE, ymPitch }

// C3: the note the instrument preview plays and the envelope view is drawn for
export const PREVIEW_NOTE = 48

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
