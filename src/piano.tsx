import React, { useEffect, useRef, useState } from 'react'
import { noteOff, noteOn } from './audio/live'
import { say } from './share-notice'
import { listenForView } from './view-keys'

type Sound = Parameters<typeof noteOn>[1]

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
const HIGH = 100 // five octaves, and the last keys at the top one
const TOP_BASE = HIGH - KEYS.length + 1
const START = 60
const BLACK = [1, 3, 6, 8, 10]
const isBlack = (n: number) => BLACK.includes(n % 12)
const NOTES = Array.from({ length: HIGH - LOW + 1 }, (_, i) => LOW + i)
const WHITES = NOTES.filter((n) => !isBlack(n)).length
const typing = (t: EventTarget | null) =>
  t instanceof Element && t.matches('input, select, textarea')

// A piano for the mouse and the computer's keyboard. `sound` is read at each note, so a key
// always plays what is picked at that moment; `name` says what that is.
export const Piano = ({
  name,
  sound,
}: {
  name: string
  sound: () => Sound
}) => {
  const box = useRef<HTMLDivElement>(null)
  const latest = useRef(sound)
  latest.current = sound
  const [base, setBase] = useState(START)
  const baseNow = useRef(base)
  baseNow.current = base
  const [down, setDown] = useState<readonly number[]>([])
  // what holds each note: a key's code or the pointer, so a key let go after Z or X ends its own note
  const held = useRef(new Map<string, number>())

  const play = useRef({
    press(by: string, note: number) {
      if (held.current.get(by) === note) return
      this.release(by)
      const sounding = [...held.current.values()].includes(note)
      held.current.set(by, note)
      setDown([...held.current.values()])
      if (!sounding)
        noteOn(note, latest.current()).catch((e) =>
          say(`Playing failed: ${e.message}`, true),
        )
    },
    release(by: string) {
      const note = held.current.get(by)
      if (note === undefined) return
      held.current.delete(by)
      setDown([...held.current.values()])
      if (![...held.current.values()].includes(note)) void noteOff(note)
    },
    silence() {
      for (const by of [...held.current.keys()]) this.release(by)
    },
  }).current

  useEffect(() => {
    const onDown = (e: KeyboardEvent) => {
      if (e.altKey || e.ctrlKey || e.metaKey || typing(e.target)) return
      // a card open over the library has the keyboard
      if (box.current?.closest('[inert]')) return
      const at = KEYS.findIndex(([code]) => code === e.code)
      const shift = e.code === 'KeyZ' ? -12 : e.code === 'KeyX' ? 12 : 0
      if (at < 0 && !shift) return
      e.preventDefault()
      if (e.repeat) return
      if (shift)
        setBase((b) =>
          b + shift < LOW || b + shift > TOP_BASE ? b : b + shift,
        )
      else play.press(e.code, baseNow.current + at)
    }
    const onUp = (e: KeyboardEvent) => play.release(e.code)
    const pointerUp = () => play.release('pointer')
    const silence = () => play.silence()
    const offKeys = listenForView('editor', { keydown: onDown, keyup: onUp })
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
  }, [play])

  let white = 0
  return (
    <div className="piano" ref={box}>
      <div className="piano-head">
        <span className="piano-name">{name}</span>
        <span>
          <kbd>A</kbd>–<kbd>;</kbd> play · <kbd>Z</kbd> <kbd>X</kbd> octave C
          {base / 12 - 1}
        </span>
      </div>
      {/* the keyboard plays it by its letters; the drawn keys are for the pointer */}
      <div className="piano-keys" aria-hidden="true">
        {NOTES.map((n) => {
          const black = isBlack(n)
          const left = `${((black ? white - 0.3 : white++) / WHITES) * 100}%`
          const press = () => play.press('pointer', n)
          return (
            // biome-ignore lint/a11y/noStaticElementInteractions: for the pointer; the keyboard has its letters
            <div
              key={n}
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
                press()
              }}
              onMouseDown={(e) => e.preventDefault()}
              onPointerEnter={() => {
                if (held.current.has('pointer')) press()
              }}
            >
              {KEYS[n - base]?.[1] ?? ''}
            </div>
          )
        })}
      </div>
    </div>
  )
}
