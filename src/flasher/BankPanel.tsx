import React from 'react'
import Panel from './Panel'
import { useSnapshot } from 'valtio'
import { previewInstrument, previewUi } from '../audio/preview'
import { FACTORY_BANK_IDS, resetBank, setBankSlot, state } from '../context'
import { say } from '../share-notice'

// What the main knob dials in config mode; written into the firmware image the flasher sends.
export default function BankPanel() {
  const snap = useSnapshot(state)
  const preview = useSnapshot(previewUi)
  const entries = Object.values(snap.library)
  const factory = entries.filter((e) => e.system)
  const mine = entries.filter((e) => !e.system).sort((a, b) => a.name.localeCompare(b.name))
  const changed = Object.keys(snap.bank).length

  return (
    <Panel id="bank" title="Instrument bank">
      <p className="info">
        The instruments the main knob dials in config mode, position 1 to {FACTORY_BANK_IDS.length}. Your bank goes into
        the module with the next firmware flash below, and stays in every later one.
      </p>
      <div className="bank-slots">
        {FACTORY_BANK_IDS.map((factoryId, slot) => {
          const id = snap.bank[slot] ?? factoryId
          const key = `bank-${slot}`
          const own = slot in snap.bank
          return (
            <div key={slot} className={`bank-slot${own ? ' changed' : ''}`}>
              <span className="pos">{slot + 1}</span>
              <select value={id} aria-label={`Bank position ${slot + 1}`} onChange={(ev) => setBankSlot(slot, ev.target.value)}>
                <optgroup label="Factory">
                  {factory.map((e) => (
                    <option key={e.id} value={e.id}>
                      {e.name}
                    </option>
                  ))}
                </optgroup>
                {mine.length > 0 && (
                  <optgroup label="Your library">
                    {mine.map((e) => (
                      <option key={e.id} value={e.id}>
                        {e.name}
                      </option>
                    ))}
                  </optgroup>
                )}
              </select>
              <button
                className={`preview${preview.playing === key ? ' playing' : ''}`}
                title="Preview (emulated YM2612)"
                onClick={() =>
                  previewInstrument(key, state.library[id].instrument).catch((e) => say(`Preview failed: ${e.message}`, true))
                }
              >
                ▶
              </button>
              <button
                className="back"
                title={own ? `Back to ${snap.library[factoryId].name}` : undefined}
                disabled={!own}
                onClick={() => setBankSlot(slot, factoryId)}
              >
                ↺
              </button>
            </div>
          )
        })}
      </div>
      <div className="actions">
        <button type="button" className="secondary" disabled={changed === 0} onClick={resetBank}>
          Restore factory bank
        </button>
        <span className="info">
          {changed === 0 ? 'factory bank' : `${changed} of ${FACTORY_BANK_IDS.length} positions changed`}
        </span>
      </div>
    </Panel>
  )
}
