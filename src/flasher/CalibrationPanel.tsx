import React, { useEffect, useState } from 'react'
import MidiIO from '../midi-io'
import { sendCaptureRests } from '../monitor/stimuli'
import { hasMidiOutput } from './MidiOutputSelect'
import Panel from './Panel'

// Rest calibration for users: what goes wrong is capturing with a cable in, so the
// conditions are a required checkbox instead of a confirm() nobody reads.
export default function CalibrationPanel() {
  const [ready, setReady] = useState(false)
  const [sent, setSent] = useState(false)
  const [, setTick] = useState(0)
  useEffect(
    () => MidiIO.sub('midiStateChanged', () => setTick((v) => v + 1)),
    [],
  )
  useEffect(
    () => MidiIO.sub('midiOutSelected', () => setTick((v) => v + 1)),
    [],
  )
  const out = hasMidiOutput()

  return (
    <Panel id="calibration" title="Calibrate rests">
      <p className="info">
        Stores this unit's resting levels (pitch, X/Y/Z and the trimmer centers)
        in its memory. Anything patched while it captures is stored as the new
        rest and detunes the module.
      </p>
      <label className="choice">
        <input
          type="checkbox"
          checked={ready}
          onChange={(ev) => {
            setReady(ev.target.checked)
            setSent(false)
          }}
        />
        All CV cables are unplugged and the three trimmers are centered
      </label>
      <div className="actions">
        <button
          type="button"
          className="primary"
          disabled={!ready || !out}
          onClick={() => {
            sendCaptureRests()
            setSent(true)
            setReady(false)
          }}
        >
          Calibrate rests
        </button>
        {!out && <span className="info">pick a MIDI output</span>}
      </div>
      {sent && (
        <div className="status ok">
          ✅ Sent. The module captures in a fraction of a second; it can't
          confirm over MIDI.
        </div>
      )}
    </Panel>
  )
}
