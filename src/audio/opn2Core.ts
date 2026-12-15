// Instrument preview on Nuked OPN2 (vendor/nuked-opn2, LGPL-2.1) built to WebAssembly.
// Pure: takes the wasm exports, so Node tests run the same code the browser does.

// the module's crystal; the manual's FM labs assume the same 8 MHz
export const YM_CLOCK_HZ = 8_000_000
export const YM_SAMPLE_RATE = YM_CLOCK_HZ / 144

export type Opn2 = {
  memory: WebAssembly.Memory
  opn2_reset(): void
  opn2_write(port: number, reg: number, val: number): void
  opn2_buffer(): number
  opn2_buffer_frames(): number
  opn2_render(frames: number): void
}

// readonly: takes valtio snapshots as well as plain instruments
type PreviewInstrument = Readonly<
  Pick<Instrument, 'al' | 'fb' | 'ams' | 'fms'>
> & {
  readonly operators: readonly Readonly<Instrument['operators'][number]>[]
}

// f = fnum * 2^(block-1) * clock / (144 * 2^20): the highest block that keeps fnum in 11 bits
export function ymPitch(hz: number): { fnum: number; block: number } {
  for (let block = 0; block < 8; block++) {
    const fnum = Math.round(
      (hz * 144 * 2 ** 20) / (YM_CLOCK_HZ * 2 ** (block - 1)),
    )
    if (fnum < 2048) return { fnum, block }
  }
  return { fnum: 2047, block: 7 }
}

// channel 1 registers, in the editor's operator order (op0=S1, op1=S3, op2=S2, op3=S4 = 0x30/34/38/3C)
export function instrumentWrites(
  inst: PreviewInstrument,
): [reg: number, val: number][] {
  const w: [number, number][] = []
  inst.operators.forEach((op, i) => {
    const base = 0x30 + 4 * i
    w.push(
      [base, (op.det << 4) | op.mul],
      [base + 0x10, op.tl],
      [base + 0x20, (op.rs << 6) | op.ar],
    )
    w.push(
      [base + 0x30, (op.am << 7) | op.d1],
      [base + 0x40, op.d2],
      [base + 0x50, (op.sl << 4) | op.rr],
    )
  })
  w.push(
    [0xb0, (inst.fb << 3) | inst.al],
    [0xb4, 0xc0 | (inst.ams << 4) | inst.fms],
  )
  return w
}

const midiToHz = (note: number) => 440 * 2 ** ((note - 69) / 12)

// One note held for gateS then released for tailS, as samples at YM_SAMPLE_RATE in [-1, 1].
export function renderNote(
  opn2: Opn2,
  inst: PreviewInstrument,
  note = 48,
  gateS = 2,
  tailS = 1.5,
): Float32Array<ArrayBuffer> {
  opn2.opn2_reset()
  for (const [reg, val] of instrumentWrites(inst)) opn2.opn2_write(0, reg, val)
  const { fnum, block } = ymPitch(midiToHz(note))
  opn2.opn2_write(0, 0xa4, (block << 3) | (fnum >> 8))
  opn2.opn2_write(0, 0xa0, fnum & 0xff)
  const gate = Math.round(gateS * YM_SAMPLE_RATE)
  const out = new Float32Array(gate + Math.round(tailS * YM_SAMPLE_RATE))
  const chunk = opn2.opn2_buffer_frames()
  let at = 0
  const fill = (until: number) => {
    while (at < until) {
      const n = Math.min(chunk, until - at)
      opn2.opn2_render(n)
      const src = new Int16Array(opn2.memory.buffer, opn2.opn2_buffer(), n)
      // one full-level operator peaks near 0.8; several carriers clip like the chip's DAC does
      for (let i = 0; i < n; i++)
        out[at + i] = Math.max(-1, Math.min(1, src[i] / 1024))
      at += n
    }
  }
  opn2.opn2_write(0, 0x28, 0xf0) // key on, all four operators, channel 1
  fill(gate)
  opn2.opn2_write(0, 0x28, 0x00)
  fill(out.length)
  return out
}
