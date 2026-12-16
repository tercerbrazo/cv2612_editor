import { proxy } from 'valtio'
import { noteOff, noteOn } from './live'

type Inst = Parameters<typeof noteOn>[1]

// octave-bounce sixteenths over Am F C G; minor chords take the minor third
const CHORDS: [root: number, third: number][] = [
  [45, 3],
  [41, 4],
  [48, 4],
  [43, 4],
]
const ARPEGGIO = CHORDS.flatMap(([root, third]) =>
  [0, 0].flatMap(() => [0, 12, 7, 12, third, 12, 7, 12].map((i) => root + i)),
)
// Bach, Prelude in C BWV 846, bars 1-4: each bar's figure twice
const BACH = [
  [60, 64, 67, 72, 76],
  [60, 62, 69, 74, 77],
  [59, 62, 67, 74, 77],
  [60, 64, 67, 72, 76],
].flatMap(([a, b, c, d, e]) => [0, 0].flatMap(() => [a, b, c, d, e, c, d, e]))
export const HOLD_PATTERNS = {
  bach: BACH,
  electro: ARPEGGIO,
  note: [48],
} as const
export const HOLD_LABEL: Record<keyof typeof HOLD_PATTERNS, string> = {
  bach: 'Bach prelude',
  electro: 'Electro arpeggio',
  note: 'One note',
}
export type HoldPattern = keyof typeof HOLD_PATTERNS
export const HOLD_STEP_S = 60 / 125 / 4 // sixteenths at 125 BPM
const GATE = 0.75 // of a step: the key lifts before the next one so each note attacks

export const holdUi = proxy({ on: false, pattern: 'bach' as HoldPattern })

let timer: ReturnType<typeof setTimeout> | undefined
let sounding: number | null = null

const release = () => {
  if (sounding !== null) void noteOff(sounding)
  sounding = null
}

// plays the pattern with whatever get() returns at each step, until stopHold()
export function startHold(get: () => Inst, onError: (e: Error) => void) {
  stopHold()
  holdUi.on = true
  const notes = HOLD_PATTERNS[holdUi.pattern]
  let step = 0
  const tick = () => {
    if (!holdUi.on) return
    const note = notes[step % notes.length]
    step++
    sounding = note
    noteOn(note, get()).catch((e) => {
      stopHold()
      onError(e)
    })
    if (notes.length === 1) return // one note: held until stopped
    timer = setTimeout(
      () => {
        release()
        timer = setTimeout(tick, HOLD_STEP_S * (1 - GATE) * 1000)
      },
      HOLD_STEP_S * GATE * 1000,
    )
  }
  tick()
}

export function stopHold() {
  clearTimeout(timer)
  timer = undefined
  release()
  holdUi.on = false
}
