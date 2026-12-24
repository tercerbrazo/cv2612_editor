import React, { useEffect, useState } from 'react'
import MidiIO from '../midi-io'

// lit from a send until this long after the CC queue empties
const ACTIVITY_MS = 80

// The editor's single MIDI output picker (MidiIO), in the header on every view.
export default function MidiOutputSelect() {
  const [, setTick] = useState(0)
  const [activity, setActivity] = useState(false)
  useEffect(() => {
    const refresh = () => setTick((v) => v + 1)
    const offState = MidiIO.sub('midiStateChanged', refresh)
    const offSelected = MidiIO.sub('midiOutSelected', refresh)
    const offProgress = MidiIO.sub('midiOutProgress', ({ done }) => {
      setActivity(true)
      if (done) setTimeout(() => setActivity(false), ACTIVITY_MS)
    })
    return () => {
      offState()
      offSelected()
      offProgress()
    }
  }, [])
  const outputs = MidiIO.getOutputs()
  const id = MidiIO.getMidiOutId()
  const err = MidiIO.getAccessError()
  const connected = outputs.some((o) => o.id === id)
  return (
    <span className="midi-out">
      <i
        className={`out-light${connected ? ' connected' : ''}${activity ? ' active' : ''}`}
        aria-hidden="true"
      />
      <select
        className={connected ? 'out' : 'out no-out'}
        aria-label="MIDI output"
        title="MIDI output: into the module's MIDI IN, used by every view"
        disabled={err !== null}
        value={connected ? id : ''}
        onChange={(ev) => MidiIO.chooseMidiOut(ev.target.value)}
      >
        <option value="">{err ? 'No MIDI access' : 'Not Connected'}</option>
        {outputs.map((o) => (
          <option key={o.id} value={o.id}>
            {o.name}
          </option>
        ))}
      </select>
    </span>
  )
}

// why the output list is empty (denied, unsupported browser), under the header; null when MIDI works
export function MidiAccessError() {
  const [, setTick] = useState(0)
  useEffect(
    () => MidiIO.sub('midiStateChanged', () => setTick((v) => v + 1)),
    [],
  )
  const err = MidiIO.getAccessError()
  if (!err) return null
  return (
    <p className="midi-access-error" role="alert">
      no MIDI access ({err}): allow MIDI for this site in Chrome{' '}
      <button
        type="button"
        className="plain"
        onClick={() => void MidiIO.init()}
      >
        Retry
      </button>
    </p>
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
