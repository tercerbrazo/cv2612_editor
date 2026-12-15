import React from 'react'
import Panel from './Panel'
import { useSnapshot } from 'valtio'
import { previewInstrument, previewUi } from '../audio/preview'
import { DEFAULT_BANK_IDS, resetBank, setBankSize, setBankSlot, shippedAt, state } from '../context'
import { BANK_CAPACITY } from '../utils/defaultBank.gen'
import { bankSummary, isShippedBank } from './bank'
import { say } from '../share-notice'

// What the main knob dials in config mode; written into the firmware image the flasher sends.
export default function BankPanel() {
  const snap = useSnapshot(state)
  const preview = useSnapshot(previewUi)
  const entries = Object.values(snap.library)
  const factory = entries.filter((e) => e.system)
  const mine = entries.filter((e) => !e.system).sort((a, b) => a.name.localeCompare(b.name))
  const shipped = isShippedBank(snap.bank, DEFAULT_BANK_IDS)

  return (
    <Panel id="bank" title="Instrument bank">
      <p className="info">
        The instruments the main knob dials in config mode, from position 1 up. Your bank goes into the module with
        the next firmware flash below, and stays in every later one.
      </p>
      <label className="bank-size">
        <span className="label">Positions</span>
        <select value={snap.bank.size} onChange={(ev) => setBankSize(Number(ev.target.value))}>
          {Array.from({ length: BANK_CAPACITY + 1 }, (_, n) => (
            <option key={n} value={n}>
              {n}
            </option>
          ))}
        </select>
        <span className="info">up to {BANK_CAPACITY}; fewer gives each one more of the knob's travel</span>
      </label>
      <div className="bank-slots">
        {Array.from({ length: snap.bank.size }, (_, slot) => {
          const factoryId = shippedAt(slot)
          const own = slot in snap.bank.overrides && !!snap.library[snap.bank.overrides[slot]]
          const id = own ? snap.bank.overrides[slot] : factoryId
          const key = `bank-${slot}`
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
        <button type="button" className="secondary" disabled={shipped} onClick={resetBank}>
          Restore factory bank
        </button>
        <span className="info">{bankSummary(snap.bank, DEFAULT_BANK_IDS)}</span>
      </div>
    </Panel>
  )
}
