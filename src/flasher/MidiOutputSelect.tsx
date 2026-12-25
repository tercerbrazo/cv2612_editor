import React, { useEffect, useState } from 'react'
import MidiIO from '../midi-io'

// The editor's single MIDI output (MidiIO), shared by every panel that uses it.
export default function MidiOutputSelect({
  disabled = false,
}: {
  disabled?: boolean
}) {
  const [, setTick] = useState(0)
  useEffect(() => {
    const refresh = () => setTick((v) => v + 1)
    const offState = MidiIO.sub('midiStateChanged', refresh)
    const offSelected = MidiIO.sub('midiOutSelected', refresh)
    return () => {
      offState()
      offSelected()
    }
  }, [])
  const outputs = MidiIO.getOutputs()
  const id = MidiIO.getMidiOutId()
  const err = MidiIO.getAccessError()
  if (err)
    return (
      <span className="midi-access-error">
        no MIDI access ({err}): allow MIDI for this site in Chrome{' '}
        <button
          type="button"
          className="plain"
          onClick={() => void MidiIO.init()}
        >
          Retry
        </button>
      </span>
    )
  return (
    <select
      disabled={disabled}
      value={outputs.some((o) => o.id === id) ? id : ''}
      onChange={(ev) => MidiIO.chooseMidiOut(ev.target.value)}
    >
      <option value="">—</option>
      {outputs.map((o) => (
        <option key={o.id} value={o.id}>
          {o.name}
        </option>
      ))}
    </select>
  )
}

// the selected output's id while it is connected, else null
export const connectedMidiOutId = (): string | null => {
  const id = MidiIO.getMidiOutId()
  return MidiIO.getOutputs().some((o) => o.id === id) ? id : null
}

export const hasMidiOutput = (): boolean => connectedMidiOutId() !== null

// connectedMidiOutId, re-rendered when a device comes or goes or the selection changes
export const useMidiOutId = (): string | null => {
  const [, setTick] = useState(0)
  useEffect(() => {
    const refresh = () => setTick((v) => v + 1)
    const offState = MidiIO.sub('midiStateChanged', refresh)
    const offSelected = MidiIO.sub('midiOutSelected', refresh)
    return () => {
      offState()
      offSelected()
    }
  }, [])
  return connectedMidiOutId()
}
