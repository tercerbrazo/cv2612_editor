import React, { useCallback, useEffect, useState } from 'react'
import { saveState, sendCrc32, syncMidi } from './context'
import { useMidiOutId } from './flasher/MidiOutputSelect'
import { MidiField } from './midi-field'
import { MidiIn } from './midi-in'
import MidiIO, { type SpeedPreset } from './midi-io'
import { readItem, STORAGE_KEY, writeItem } from './utils/storage'

const speedPresetOptions: { value: SpeedPreset; label: string }[] = [
  { value: 'turbo', label: '🚀 Turbo' },
  { value: 'fast', label: '🐇 Fast' },
  { value: 'normal', label: '🐕 Normal' },
  { value: 'slow', label: '🐢 Slow' },
  { value: 'shitty', label: '💩 Shitty' },
]

const NO_OUT_HINT = 'Pick a MIDI output first, at the top right'

const Midi = () => {
  const [speed, setSpeed] = useState('normal')
  // the output itself is picked in the header
  const noOut = useMidiOutId() === null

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

  return (
    <nav className="midi">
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
