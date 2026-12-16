// The module's portamento, for the previews: a constant-rate slide in the firmware's own units
// (Q16 cv counts, rates from glide.gen.ts), stepped the way its glide_step does.
import { CV_COUNTS_PER_SEMI, GLIDE_RATE_Q16 } from '../utils/glide.gen.ts'

const Q16 = 65536
// how often a preview rewrites a sliding voice's pitch
export const GLIDE_TICK_MS = 4

export const glideRate = (setting: number) =>
  GLIDE_RATE_Q16[Math.max(0, Math.min(GLIDE_RATE_Q16.length - 1, setting))]

export const noteToQ16 = (note: number) => note * CV_COUNTS_PER_SEMI * Q16
export const q16ToNote = (pos: number) => pos / (CV_COUNTS_PER_SEMI * Q16)

// pos moved dtMs toward target at rate, never past it (the firmware's glide_step)
export function glideStep(
  pos: number,
  target: number,
  rate: number,
  dtMs: number,
): number {
  const step = rate * dtMs
  if (pos < target) return target - pos <= step ? target : pos + step
  return pos - target <= step ? target : pos - step
}

// how long a glide from one note to another takes, in ms (0 when off)
export const glideMs = (from: number, to: number, setting: number) => {
  const rate = glideRate(setting)
  return rate ? Math.abs(noteToQ16(to) - noteToQ16(from)) / rate : 0
}

type Slide = { from: number; to: number; rate: number; t0: number }

// Per voice: a strike glides from the voice's last pitch; a voice that never sounded lands.
export class GlideVoices {
  private slides = new Map<number, Slide>()
  private last = new Map<number, number>()

  // the note the voice sounds at nowMs
  at(ch: number, nowMs: number): number | undefined {
    const s = this.slides.get(ch)
    if (!s) return this.last.get(ch)
    const pos = glideStep(
      noteToQ16(s.from),
      noteToQ16(s.to),
      s.rate,
      nowMs - s.t0,
    )
    if (pos === noteToQ16(s.to)) {
      this.slides.delete(ch)
      this.last.set(ch, s.to)
      return s.to
    }
    return q16ToNote(pos)
  }

  // a new note on ch: returns the note it starts from
  strike(ch: number, note: number, setting: number, nowMs: number): number {
    const from = this.at(ch, nowMs)
    const rate = glideRate(setting)
    this.slides.delete(ch)
    this.last.set(ch, note)
    if (!rate || from === undefined || from === note) return note
    this.slides.set(ch, { from, to: note, rate, t0: nowMs })
    return from
  }

  gliding(): number[] {
    return [...this.slides.keys()]
  }
}
