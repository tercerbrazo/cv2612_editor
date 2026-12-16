import { heardDetune } from './detune.ts'

// What a reader could not take whole from a file it accepts; every note reaches the user.
export class ImportReport {
  readonly notes: string[] = []
  reason = ''

  note(text: string) {
    this.notes.push(text)
  }

  reject(reason: string): null {
    this.reason = reason
    return null
  }

  // a value wider than its field keeps its low bits
  field(where: string, raw: number, bits: number): number {
    const v = raw & ((1 << bits) - 1)
    if (v !== raw)
      this.note(
        `${where} ${raw} is out of range (0..${(1 << bits) - 1}), read as ${v}`,
      )
    return v
  }

  detune(where: string, raw: number): number {
    const v = this.field(`${where} detune`, raw, 3)
    return heardDetune(v)
  }

  unsupported(where: string, what: string, raw: number) {
    if (raw)
      this.note(
        `${where} ${what} ${raw} is not supported by the YM2612 module and was dropped`,
      )
  }

  size(got: number, want: number) {
    if (got > want)
      this.note(
        `${got - want} extra byte${got - want > 1 ? 's' : ''} after the instrument ignored`,
      )
  }
}

export const OP_NAMES = [
  'operator 1',
  'operator 3',
  'operator 2',
  'operator 4',
] as const
