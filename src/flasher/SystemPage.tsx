import React from 'react'
import Diagnostics from '../diagnostics/Diagnostics'
import BankPanel from './BankPanel'
import CalibrationPanel from './CalibrationPanel'
import EditorDataPanel from './EditorDataPanel'
import FirmwareFlasher from './FirmwareFlasher'
import MidiOutputSelect from './MidiOutputSelect'

// /system: the module itself, and the editor's data as a whole
export default function SystemPage({ admin }: { admin: boolean }) {
  return (
    <div className="system-page">
      <div className="system-midi">
        <span className="label">MIDI output</span>
        <MidiOutputSelect />
        <span className="info">
          into the module's MIDI IN; used by everything on this page
        </span>
      </div>
      <BankPanel />
      <FirmwareFlasher admin={admin} ownMidiOutput={false} />
      {/* factory step: a capture with a cable plugged detunes the unit */}
      {admin && <CalibrationPanel />}
      {admin && <Diagnostics />}
      <EditorDataPanel />
    </div>
  )
}
