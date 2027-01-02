import React, { useEffect, useRef, useState } from 'react'
import { subscribe } from 'valtio'
import { deepClone } from 'valtio/utils'
import {
  type Heard,
  liveInstrument,
  noteOff,
  noteOn,
  pedal,
} from './audio/live'
import { state } from './context'
import { libraryUi } from './library-ui'
import { MidiField } from './midi-field'
import MidiIO, { COMPUTER_KEYS } from './midi-io'
import { usePianoKeys } from './piano'
import { say } from './share-notice'
import { lastSelected } from './utils/lastCell'

// the instrument being edited, with its scene's LFO and on its voice's outputs
export const edited = (): Heard => {
  const { sid, cid } = lastSelected(state.selection)
  const { scenes, routing } = state.patches[state.pid]
  return {
    inst: deepClone(scenes[sid].channels[cid]),
    lfo: scenes[sid].lfo,
    routing: routing[cid],
  }
}

// what a keyboard plays: the one picked in the open instrument library, else the edited instrument;
// picked there, the edited one still plays with its unsaved edits, and any other as the cell would
const heardEntry = () =>
  state.browserOn && state.browserType === 'instruments'
    ? state.library[libraryUi.picked.instruments ?? '']
    : undefined
export const heard = (): Heard => {
  const entry = heardEntry()
  const cell = edited()
  const { sid, cid } = lastSelected(state.selection)
  const { origin } = state.patches[state.pid].scenes[sid].channels[cid]
  return entry && entry.id !== origin
    ? { ...cell, inst: deepClone(entry.instrument) }
    : cell
}

// a keyboard on the chosen input plays it on the emulated chip
export const MidiIn = () => {
  const [inputs, setInputs] = useState<MIDIInput[]>([])
  const [selected, setSelected] = useState('')
  const [activity, setActivity] = useState(false)
  const picker = useRef<HTMLSelectElement>(null)
  // the computer's keys play as a controller does; over an open library its piano has them
  usePianoKeys(
    picker,
    (note, on) => MidiIO.pub('midiNote', { note, on }),
    selected === COMPUTER_KEYS,
  )

  useEffect(() => {
    const offInputs = MidiIO.sub('midiInputs', (m) => {
      setInputs(m.inputs)
      setSelected(m.selected)
    })
    let blink: ReturnType<typeof setTimeout> | undefined
    const play = (p: Promise<void>) =>
      p.catch((e) => say(`Playing failed: ${e.message}`, true))
    const offNote = MidiIO.sub('midiNote', ({ note, on }) => {
      setActivity(true)
      clearTimeout(blink)
      blink = setTimeout(() => setActivity(false), 100)
      play(on ? noteOn(note, heard()) : noteOff(note))
    })
    const offPedal = MidiIO.sub('midiPedal', ({ down }) => play(pedal(down)))
    const offEdit = subscribe(state, () => {
      liveInstrument(heard())
    })
    return () => {
      for (const off of [offInputs, offNote, offPedal, offEdit]) off()
      clearTimeout(blink)
    }
  }, [])

  return (
    <MidiField caption="Controller In" led={activity}>
      <select
        ref={picker}
        className="in"
        title={
          selected === COMPUTER_KEYS
            ? 'Keys A to ; and the row above play the edited instrument; Z and X change the octave'
            : 'Controller In: play the edited instrument, or the one picked in the open library, from a keyboard'
        }
        value={selected}
        onChange={(ev) => MidiIO.setMidiInId(ev.target.value)}
      >
        <option value="">No controller</option>
        <option value={COMPUTER_KEYS}>Computer Keyboard</option>
        {inputs.map((i) => (
          <option key={i.id} value={i.id}>
            {i.name}
          </option>
        ))}
      </select>
    </MidiField>
  )
}
