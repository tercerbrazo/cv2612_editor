import React, { type RefObject, useEffect, useRef, useState } from 'react'
import { proxy, useSnapshot } from 'valtio'
import { type Heard, noteOff, noteOn } from './audio/live'
import { say } from './share-notice'
import { editsText, listenForView } from './view-keys'

// by position, not letter, so every layout gets the same shape: the home row is the white keys,
// the row above the black ones
const KEYS = [
  ['KeyA', 'A'],
  ['KeyW', 'W'],
  ['KeyS', 'S'],
  ['KeyE', 'E'],
  ['KeyD', 'D'],
  ['KeyF', 'F'],
  ['KeyT', 'T'],
  ['KeyG', 'G'],
  ['KeyY', 'Y'],
  ['KeyH', 'H'],
  ['KeyU', 'U'],
  ['KeyJ', 'J'],
  ['KeyK', 'K'],
  ['KeyO', 'O'],
  ['KeyL', 'L'],
  ['KeyP', 'P'],
  ['Semicolon', ';'],
]
const LOW = 36
const HIGH = 100 // the last key at the top octave
const TOP_BASE = HIGH - KEYS.length + 1
const START = 60
const BLACK = [1, 3, 6, 8, 10]
const isBlack = (n: number) => BLACK.includes(n % 12)
const WHITES = KEYS.filter((_, i) => !isBlack(i)).length

// one octave for the drawn piano and for the letters alone
const pianoUi = proxy({ base: START })
const canMove = (by: number) =>
  pianoUi.base + by >= LOW && pianoUi.base + by <= TOP_BASE
const move = (by: number) => {
  if (canMove(by)) pianoUi.base += by
}

// The computer's keys as a piano while `on`: letters by position, Z and X move them by octaves.
// `box` is anything in the page: while it is inert, a dialog open over it has the keyboard.
export const usePianoKeys = (
  box: RefObject<HTMLElement | null>,
  play: (note: number, on: boolean) => void,
  on = true,
) => {
  const latest = useRef(play)
  latest.current = play
  const [down, setDown] = useState<readonly number[]>([])
  // what holds each note: a key's code or the pointer, so a key let go after Z or X ends its own note
  const held = useRef(new Map<string, number>())

  const hand = useRef({
    press(by: string, note: number) {
      if (held.current.get(by) === note) return
      this.release(by)
      const sounding = [...held.current.values()].includes(note)
      held.current.set(by, note)
      setDown([...held.current.values()])
      if (!sounding) latest.current(note, true)
    },
    release(by: string) {
      const note = held.current.get(by)
      if (note === undefined) return
      held.current.delete(by)
      setDown([...held.current.values()])
      if (![...held.current.values()].includes(note))
        latest.current(note, false)
    },
    silence() {
      for (const by of [...held.current.keys()]) this.release(by)
    },
  }).current

  useEffect(() => {
    if (!on) return
    const onDown = (e: KeyboardEvent) => {
      if (e.altKey || e.ctrlKey || e.metaKey || editsText(e.target)) return
      if (box.current?.closest('[inert]')) return
      const at = KEYS.findIndex(([code]) => code === e.code)
      const shift = e.code === 'KeyZ' ? -12 : e.code === 'KeyX' ? 12 : 0
      if (at < 0 && !shift) return
      e.preventDefault() // a picker with the focus would jump to the letter
      if (e.repeat) return
      if (shift) move(shift)
      else hand.press(e.code, pianoUi.base + at)
    }
    const onUp = (e: KeyboardEvent) => hand.release(e.code)
    const pointerUp = () => hand.release('pointer')
    const silence = () => hand.silence()
    const offKeys = listenForView(
      'editor',
      { keydown: onDown, keyup: onUp },
      true,
    )
    window.addEventListener('pointerup', pointerUp)
    window.addEventListener('pointercancel', pointerUp)
    window.addEventListener('blur', silence)
    return () => {
      offKeys()
      window.removeEventListener('pointerup', pointerUp)
      window.removeEventListener('pointercancel', pointerUp)
      window.removeEventListener('blur', silence)
      silence()
    }
  }, [on, box, hand])

  return { down, held, press: (note: number) => hand.press('pointer', note) }
}

// The piano drawn, for the mouse and the computer's keys. `sound` is read at each note, so a key
// always plays what is picked at that moment.
export const Piano = ({ sound }: { sound: () => Heard }) => {
  const box = useRef<HTMLDivElement>(null)
  const { base } = useSnapshot(pianoUi)
  const { down, held, press } = usePianoKeys(box, (note, on) => {
    if (!on) return void noteOff(note)
    noteOn(note, sound()).catch((e) =>
      say(`Playing failed: ${e.message}`, true),
    )
  })

  let white = 0
  return (
    <div className="piano" ref={box}>
      <div className="piano-octave">
        <span>C{base / 12 - 1}</span>
        {[
          ['Z', 'octave down', -12] as const,
          ['X', 'octave up', 12] as const,
        ].map(([letter, label, by]) => (
          <button
            type="button"
            key={letter}
            aria-label={label}
            disabled={!canMove(by)}
            // the picked row keeps the focus
            onMouseDown={(e) => e.preventDefault()}
            onClick={() => move(by)}
          >
            {letter}
          </button>
        ))}
      </div>
      {/* the keyboard plays it by its letters; the drawn keys are for the pointer */}
      <div className="piano-keys" aria-hidden="true">
        {KEYS.map(([, letter], i) => {
          const n = base + i
          const black = isBlack(n)
          const left = `${((black ? white - 0.3 : white++) / WHITES) * 100}%`
          return (
            // biome-ignore lint/a11y/noStaticElementInteractions: for the pointer; the keyboard has its letters
            <div
              key={letter}
              data-note={n}
              className={`${black ? 'black' : 'white'}${down.includes(n) ? ' down' : ''}`}
              style={{
                left,
                width: `${((black ? 0.6 : 1) / WHITES) * 100}%`,
              }}
              onPointerDown={(e) => {
                if (e.button !== 0) return
                // the picked row keeps the focus; a touch may glide to the next key
                e.preventDefault()
                e.currentTarget.releasePointerCapture?.(e.pointerId)
                press(n)
              }}
              onMouseDown={(e) => e.preventDefault()}
              onPointerEnter={() => {
                if (held.current.has('pointer')) press(n)
              }}
            >
              {letter}
            </div>
          )
        })}
      </div>
    </div>
  )
}
