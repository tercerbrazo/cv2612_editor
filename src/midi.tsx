import React, { useCallback, useEffect, useRef, useState } from 'react'
import { saveState, sendCrc32, syncMidi } from './context'
import { MidiField } from './midi-field'
import { MidiIn } from './midi-in'
import MidiIO, { type SpeedPreset } from './midi-io'
import {
  loadMidiOutId,
  readItem,
  STORAGE_KEY,
  writeItem,
} from './utils/storage'

const activityDuration = 80

const speedPresetOptions: { value: SpeedPreset; label: string }[] = [
  { value: 'turbo', label: '🚀 Turbo' },
  { value: 'fast', label: '🐇 Fast' },
  { value: 'normal', label: '🐕 Normal' },
  { value: 'slow', label: '🐢 Slow' },
  { value: 'shitty', label: '💩 Shitty' },
]

const NO_OUT_HINT = 'Pick a MIDI Out first'

const Midi = () => {
  const [speed, setSpeed] = useState('normal')
  const [midiOutId, setMidiOutId] = useState('-')
  const [midiOuts, setMidiOuts] = useState<MIDIOutput[]>([])
  const knownOutIdsRef = useRef('')
  const [midiOutActivity, setMidiOutActivity] = useState(false)

  useEffect(() => {
    if (midiOutId !== '-') MidiIO.setMidiOutId(midiOutId)
  }, [midiOutId])

  useEffect(() => {
    const speed = (readItem(STORAGE_KEY.speedPreset) || 'normal') as SpeedPreset
    MidiIO.setSpeedPreset(speed)
    setSpeed(speed)
  }, [])

  const handleSpeedChange = useCallback((speed: SpeedPreset) => {
    setSpeed(speed)
    MidiIO.setSpeedPreset(speed)
    writeItem(STORAGE_KEY.speedPreset, speed)
  }, [])

  useEffect(() => {
    const unsubMidiStateChanged = MidiIO.sub(
      'midiStateChanged',
      ({ outputs }) => {
        // compare by id: stringifying host MIDIOutput objects yields '{}',
        // which made the unplug-to-empty transition invisible
        const ids = outputs.map((a) => a.id).join()
        if (knownOutIdsRef.current !== ids) {
          knownOutIdsRef.current = ids
          const mOut = loadMidiOutId() || ''
          setMidiOutId(outputs.some((a) => a.id === mOut) ? mOut : '')
          setMidiOuts(outputs)
        }
      },
    )
    // a selection made elsewhere (System, Programmer) must show here too
    const unsubMidiOutSelected = MidiIO.sub('midiOutSelected', ({ id }) =>
      setMidiOutId(id),
    )
    const unsubMidiOutProgress = MidiIO.sub('midiOutProgress', ({ done }) => {
      setMidiOutActivity(true)
      if (done) setTimeout(() => setMidiOutActivity(false), activityDuration)
    })

    return () => {
      unsubMidiStateChanged()
      unsubMidiOutSelected()
      unsubMidiOutProgress()
    }
  }, [])

  const noOut = !midiOuts.some((o) => o.id === midiOutId)

  return (
    <nav className="midi">
      <MidiField caption="MIDI Out" led={midiOutActivity} warn={noOut}>
        <select
          className={noOut ? 'out no-out' : 'out'}
          value={midiOutId}
          onChange={(ev) => setMidiOutId(ev.target.value)}
        >
          <option key="" value="">
            Not Connected
          </option>
          {midiOuts.map((o) => (
            <option key={o.id} value={o.id}>
              {o.name}
            </option>
          ))}
        </select>
      </MidiField>
      <MidiIn />
      <MidiField caption="Speed">
        <select
          className="speed"
          value={speed}
          onChange={(ev) => handleSpeedChange(ev.target.value as SpeedPreset)}
        >
          {speedPresetOptions.map((o) => (
            <option key={o.value} value={o.value}>
              {o.label}
            </option>
          ))}
        </select>
      </MidiField>
      <MidiField caption="Module">
        <div className="actions">
          <a
            href="/"
            title="Sync MIDI"
            className={noOut ? 'disabled' : ''}
            data-title={noOut ? NO_OUT_HINT : undefined}
            onClick={(ev) => {
              ev.preventDefault()
              if (noOut) return
              syncMidi()
            }}
          >
            SYNC
          </a>
          <a
            href="/"
            title="Verify State Checksum"
            className={noOut ? 'disabled' : ''}
            data-title={noOut ? NO_OUT_HINT : undefined}
            onClick={(ev) => {
              ev.preventDefault()
              if (noOut) return
              sendCrc32()
            }}
          >
            VERIFY
          </a>
          <a
            href="/"
            title="Save state to EEPROM"
            className={noOut ? 'disabled' : ''}
            data-title={noOut ? NO_OUT_HINT : undefined}
            onClick={(ev) => {
              ev.preventDefault()
              if (noOut) return
              void saveState()
            }}
          >
            SAVE STATE
          </a>
        </div>
      </MidiField>
    </nav>
  )
}

export default Midi
