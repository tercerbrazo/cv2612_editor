import React, { useState } from 'react'
import { resetModuleToFactory } from '../context'
import { CALIBRATION_KEPT } from './FirmwareFlasher'
import { useMidiOutId } from './MidiOutputSelect'
import Panel from './Panel'

// Over MIDI, no firmware change: the module's patches, settings and bindings become a
// fresh EEPROM's. Replaces work on the module, so it needs a ticked box first.
export default function FactoryResetPanel() {
  const [sure, setSure] = useState(false)
  const [sent, setSent] = useState(false)
  const out = useMidiOutId() !== null

  return (
    <Panel id="factory-reset" title="Reset to factory">
      <p className="info">
        Replaces the patches, settings and modulation bindings stored in the
        module with the factory ones, over MIDI. The firmware stays as it is.{' '}
        {CALIBRATION_KEPT} The editor keeps your current patch and opens the
        factory one as a new patch.
      </p>
      <label className="choice">
        <input
          type="checkbox"
          checked={sure}
          onChange={(ev) => {
            setSure(ev.target.checked)
            setSent(false)
          }}
        />
        Replace what the module stores now
      </label>
      <div className="actions">
        <button
          type="button"
          className="primary"
          data-ui="factory-reset-midi"
          disabled={!sure || !out}
          onClick={() => {
            void resetModuleToFactory('Factory')
            setSent(true)
            setSure(false)
          }}
        >
          Reset to factory
        </button>
        {!out && <span className="info">pick a MIDI output</span>}
      </div>
      {sent && (
        <div className="status ok">
          ✅ Sent and saved on the module. The LED blinks green when its memory
          matches the editor.
        </div>
      )}
    </Panel>
  )
}
