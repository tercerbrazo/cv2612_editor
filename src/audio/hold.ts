import { proxy } from 'valtio'
import { noteOff, noteOn } from './live'
import { ARPEGGIO, ARPEGGIO_STEP_S, HELD_NOTE } from './patterns'

type Inst = Parameters<typeof noteOn>[1]

export const HOLDS = { note: HELD_NOTE, arpeggio: ARPEGGIO } as const
export type Hold = keyof typeof HOLDS
const GATE = 0.75 // of a step: the key lifts before the next one so each note attacks

export const holdUi = proxy({ playing: null as Hold | null })

let timer: ReturnType<typeof setTimeout> | undefined
let sounding: number | null = null

const release = () => {
  if (sounding !== null) void noteOff(sounding)
  sounding = null
}

// plays with whatever get() returns at each step, until stopHold(); one note is held throughout
export function startHold(
  hold: Hold,
  get: () => Inst,
  onError: (e: Error) => void,
  glide: () => number = () => 0,
) {
  stopHold()
  holdUi.playing = hold
  const notes = HOLDS[hold]
  let step = 0
  const tick = () => {
    if (holdUi.playing !== hold) return
    const note = notes[step % notes.length]
    step++
    sounding = note
    noteOn(note, get(), glide()).catch((e) => {
      stopHold()
      onError(e)
    })
    if (notes.length === 1) return
    timer = setTimeout(
      () => {
        release()
        timer = setTimeout(tick, ARPEGGIO_STEP_S * (1 - GATE) * 1000)
      },
      ARPEGGIO_STEP_S * GATE * 1000,
    )
  }
  tick()
}

export function stopHold() {
  clearTimeout(timer)
  timer = undefined
  release()
  holdUi.playing = null
}
