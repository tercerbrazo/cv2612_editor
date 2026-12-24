import React from 'react'
import Diagnostics from '../diagnostics/Diagnostics'
import BankPanel from './BankPanel'
import CalibrationPanel from './CalibrationPanel'
import EditorDataPanel from './EditorDataPanel'
import FactoryResetPanel from './FactoryResetPanel'
import FirmwareFlasher from './FirmwareFlasher'
import FwTargetSelect from './FwTargetSelect'

// Setup (/setup): the module itself, and the editor's data as a whole; MIDI output is in the header
export default function SystemPage({ admin }: { admin: boolean }) {
  return (
    <div className="system-page">
      <FwTargetSelect admin={admin} />
      <BankPanel />
      <FirmwareFlasher admin={admin} />
      <CalibrationPanel />
      <FactoryResetPanel />
      {admin && <Diagnostics />}
      <EditorDataPanel />
    </div>
  )
}
