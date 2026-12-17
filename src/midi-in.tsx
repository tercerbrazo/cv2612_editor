import React, { useEffect, useState } from 'react'
import { subscribe } from 'valtio'
import { deepClone } from 'valtio/utils'
import { liveInstrument, noteOff, noteOn } from './audio/live'
import { state } from './context'
import { MidiField } from './midi-field'
import MidiIO from './midi-io'
import { say } from './share-notice'
import { lastSelected } from './utils/lastCell'

// the instrument being edited, as the preview plays it
export const edited = () => {
  const { sid, cid } = lastSelected(state.selection)
  return deepClone(state.patches[state.pid].scenes[sid].channels[cid])
}

// a keyboard on the chosen input plays the edited instrument on the emulated chip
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
    const offNote = MidiIO.sub('midiNote', ({ note, on }) => {
      setActivity(true)
      clearTimeout(blink)
      blink = setTimeout(() => setActivity(false), 100)
      ;(on ? noteOn(note, edited()) : noteOff(note)).catch((e) =>
        say(`Playing failed: ${e.message}`, true),
      )
    })
    const offEdit = subscribe(state, () => {
      liveInstrument(edited())
    })
    return () => {
      offInputs()
      offNote()
      offEdit()
      clearTimeout(blink)
    }
  }, [])

  return (
    <MidiField caption="MIDI In" led={activity}>
      <select
        className="in"
        title="MIDI In: play the edited instrument from a keyboard"
        value={selected}
        onChange={(ev) => MidiIO.setMidiInId(ev.target.value)}
      >
        <option value="">No MIDI In</option>
        {inputs.map((i) => (
          <option key={i.id} value={i.id}>
            {i.name}
          </option>
        ))}
      </select>
    </MidiField>
  )
}
