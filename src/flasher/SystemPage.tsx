import React from 'react'
import Diagnostics from '../diagnostics/Diagnostics'
import { HelpLink } from '../help-link'
import BankPanel from './BankPanel'
import CalibrationPanel from './CalibrationPanel'
import EditorDataPanel from './EditorDataPanel'
import FactoryResetPanel from './FactoryResetPanel'
import FirmwareFlasher from './FirmwareFlasher'
import FwTargetSelect from './FwTargetSelect'
import MidiOutputSelect from './MidiOutputSelect'

// /system: the module itself, and the editor's data as a whole
export default function SystemPage({ admin }: { admin: boolean }) {
  return (
    <div className="system-page">
      <div className="system-midi">
        <span className="label">
          MIDI output
          <HelpLink topic="system-midi" />
        </span>
        <MidiOutputSelect />
        <span className="info">
          into the module's MIDI IN; used by everything on this page
        </span>
      </div>
      <FwTargetSelect admin={admin} />
      <BankPanel />
      <FirmwareFlasher admin={admin} ownMidiOutput={false} />
      <CalibrationPanel />
      <FactoryResetPanel />
      {admin && <Diagnostics />}
      <EditorDataPanel />
    </div>
  )
}
