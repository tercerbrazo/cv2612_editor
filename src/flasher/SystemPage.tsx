import React from 'react'
import CalibrationPanel from './CalibrationPanel'
import FirmwareFlasher from './FirmwareFlasher'
import MidiOutputSelect from './MidiOutputSelect'

// /system: what the user does to the module itself, not to its sound.
export default function SystemPage() {
  return (
    <div className="system-page">
      <div className="system-midi">
        <span className="label">MIDI output</span>
        <MidiOutputSelect />
        <span className="info">into the module's MIDI IN; used by everything on this page</span>
      </div>
      <FirmwareFlasher internal={false} ownMidiOutput={false} />
      <CalibrationPanel />
    </div>
  )
}
