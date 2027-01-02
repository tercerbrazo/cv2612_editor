import React, { useEffect, useState } from 'react'
import { subscribe } from 'valtio'
import { deepClone } from 'valtio/utils'
import { liveInstrument, noteOff, noteOn, pedal } from './audio/live'
import { state } from './context'
import { libraryUi } from './library-ui'
import { MidiField } from './midi-field'
import MidiIO from './midi-io'
import { say } from './share-notice'
import { lastSelected } from './utils/lastCell'

// the instrument being edited, as the preview plays it
export const edited = () => {
  const { sid, cid } = lastSelected(state.selection)
  return deepClone(state.patches[state.pid].scenes[sid].channels[cid])
}

// what a keyboard plays: the row reached in the open instrument library, else the edited instrument
export const heardEntry = () =>
  state.browserOn && state.browserType === 'instruments'
    ? state.library[libraryUi.heard]
    : undefined
export const heard = () => {
  const entry = heardEntry()
  return entry ? deepClone(entry.instrument) : edited()
}

// a keyboard on the chosen input plays it on the emulated chip
export const MidiIn = () => {
  const [inputs, setInputs] = useState<MIDIInput[]>([])
  const [selected, setSelected] = useState('')
  const [activity, setActivity] = useState(false)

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
        className="in"
        title="Controller In: play the edited instrument, or the one picked in the open library, from a keyboard"
        value={selected}
        onChange={(ev) => MidiIO.setMidiInId(ev.target.value)}
      >
        <option value="">No controller</option>
        {inputs.map((i) => (
          <option key={i.id} value={i.id}>
            {i.name}
          </option>
        ))}
      </select>
    </MidiField>
  )
}
