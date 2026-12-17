import React, { useEffect, useRef, useState } from 'react'
import { useSnapshot } from 'valtio'
import { PreviewButton } from '../audio/PreviewButton'
import { loadBank, saveBank } from '../bank-files'
import {
  DEFAULT_BANK_IDS,
  resetBank,
  setBankSize,
  setBankSlot,
  shippedAt,
  state,
} from '../context'
import { usePopupEscape } from '../escape'
import {
  importInstrumentFiles,
  importInstrumentLink,
} from '../import-instruments'
import { BANK_CAPACITY } from '../utils/defaultBank.gen'
import { INIT_INSTRUMENT_ID } from '../utils/persist'
import {
  INSTRUMENT_FILE_ACCEPT,
  INSTRUMENT_FORMATS,
} from '../utils/readInstrumentFile'
import { XButton } from '../x-button'
import {
  bankBytes,
  bankSummary,
  isShippedBank,
  userBankInstruments,
} from './bank'
import { pendingSlots, toHex } from './onModule'
import { onModule } from './onModuleStore'
import Panel from './Panel'

// «+»: one instrument from a file or a pasted share link, into the library and onto this position
function AddToSlot({ slot, onDone }: { slot: number; onDone: () => void }) {
  const [link, setLink] = useState('')
  const box = useRef<HTMLDivElement>(null)
  useEffect(() => {
    const out = (ev: MouseEvent) => {
      const t = ev.target as HTMLElement
      if (!box.current?.contains(t) && !t.closest('button.add.open')) onDone()
    }
    document.addEventListener('mousedown', out)
    return () => document.removeEventListener('mousedown', out)
  }, [onDone])
  usePopupEscape(onDone)
  const put = (id: string | null | undefined) => {
    if (!id) return
    setBankSlot(slot, id)
    onDone()
  }
  return (
    <div
      ref={box}
      className="bank-add"
      role="dialog"
      aria-label={`Add an instrument to position ${slot + 1}`}
    >
      <div className="title">
        Load an instrument into position {slot + 1}
        <XButton title="Close" onClick={onDone} />
      </div>
      <label className="file">
        Open file…
        <input
          type="file"
          accept={INSTRUMENT_FILE_ACCEPT}
          onChange={async (ev) => {
            const files = ev.target.files
            if (files?.length) put((await importInstrumentFiles([files[0]]))[0])
            ev.target.value = ''
          }}
        />
      </label>
      <span className="info">
        {INSTRUMENT_FORMATS.map((f) => (
          <a
            key={f.ext}
            href={f.spec}
            target="_blank"
            rel="noreferrer"
            title={`${f.app} format`}
          >
            .{f.ext}
          </a>
        ))}
      </span>
      <form
        onSubmit={(ev) => {
          ev.preventDefault()
          put(importInstrumentLink(link))
        }}
      >
        <input
          // biome-ignore lint/a11y/noAutofocus: the field opens on the user's click on +
          autoFocus
          type="text"
          placeholder="Paste a share link"
          value={link}
          onChange={(ev) => setLink(ev.target.value)}
        />
        <button type="submit" disabled={!link.trim()}>
          Add
        </button>
      </form>
    </div>
  )
}

// What the PATCH knob dials in config mode; written into the firmware image the flasher sends.
export default function BankPanel() {
  const snap = useSnapshot(state)
  const entries = Object.values(snap.library)
  const factory = entries.filter((e) => e.system)
  const mine = entries
    .filter((e) => !e.system)
    .sort((a, b) => a.name.localeCompare(b.name))
  const shipped = isShippedBank(snap.bank, DEFAULT_BANK_IDS)
  const [adding, setAdding] = useState<number | null>(null)
  const sent = useSnapshot(onModule)
  const current = bankBytes(
    // state, not snap: the encoders take mutable types; snap above already re-renders on change
    userBankInstruments(
      state.bank,
      DEFAULT_BANK_IDS,
      state.library,
      INIT_INSTRUMENT_ID,
    ),
  ).map(toHex)
  const pending = new Set(
    sent.record?.bank ? pendingSlots(current, sent.record) : [],
  )

  return (
    <Panel id="bank" title="Instrument bank">
      <p className="info">
        The instruments the PATCH knob dials in config mode, from position 1 up.
        Your bank goes into the module with the next firmware flash below, and
        stays in every later one.
      </p>
      <p className="info on-module">
        {sent.problem
          ? `Can't tell what the module holds: ${sent.problem}.`
          : !sent.record
            ? "No flash from this browser yet: the editor can't read the module, so it doesn't know what it holds."
            : `On the module (last flash from this browser, ${new Date(
                sent.record.at,
              ).toLocaleString(undefined, {
                dateStyle: 'short',
                timeStyle: 'short',
              })}): ${sent.record.firmware}, ${
                !sent.record.bank
                  ? 'a firmware without an editable bank.'
                  : `${sent.record.bank.length} positions. ${
                      pending.size === 0
                        ? 'Your bank matches it.'
                        : `${pending.size} ${pending.size === 1 ? 'differs' : 'differ'} (marked •): ${pending.size === 1 ? 'it goes' : 'they go'} in with the next flash.`
                    }`
              }`}
      </p>
      <label className="bank-size">
        <span className="label">Positions</span>
        <select
          value={snap.bank.size}
          onChange={(ev) => setBankSize(Number(ev.target.value))}
        >
          {Array.from({ length: BANK_CAPACITY + 1 }, (_, n) => (
            // biome-ignore lint/suspicious/noArrayIndexKey: the count is its identity
            <option key={n} value={n}>
              {n}
            </option>
          ))}
        </select>
        <span className="info">
          up to {BANK_CAPACITY}; fewer gives each one more of the knob's travel
        </span>
      </label>
      <div className="bank-slots">
        {Array.from({ length: snap.bank.size }, (_, slot) => {
          const factoryId = shippedAt(slot)
          const own =
            slot in snap.bank.overrides &&
            !!snap.library[snap.bank.overrides[slot]]
          const id = own ? snap.bank.overrides[slot] : factoryId
          const key = `bank-${slot}`
          return (
            <div
              // biome-ignore lint/suspicious/noArrayIndexKey: a dial position: the index is its identity
              key={slot}
              className={`bank-slot${own ? ' changed' : ''}${pending.has(slot) ? ' pending' : ''}`}
            >
              <span
                className="pos"
                title={
                  pending.has(slot)
                    ? `The module has ${sent.record?.bank?.[slot]?.name ?? 'nothing'} here`
                    : undefined
                }
              >
                {slot + 1}
              </span>
              <select
                value={id}
                aria-label={`Bank position ${slot + 1}`}
                onChange={(ev) => setBankSlot(slot, ev.target.value)}
              >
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
              <PreviewButton
                id={key}
                instrument={state.library[id].instrument}
              />
              <button
                type="button"
                className={`add${adding === slot ? ' open' : ''}`}
                title="Add from a file or a share link"
                aria-expanded={adding === slot}
                onClick={() => setAdding(adding === slot ? null : slot)}
              >
                +
              </button>
              <button
                type="button"
                className="back"
                title={
                  own ? `Back to ${snap.library[factoryId].name}` : undefined
                }
                disabled={!own}
                onClick={() => setBankSlot(slot, factoryId)}
              >
                ↺
              </button>
              {adding === slot && (
                <AddToSlot slot={slot} onDone={() => setAdding(null)} />
              )}
            </div>
          )
        })}
      </div>
      <div className="actions">
        <button
          type="button"
          className="plain"
          data-ui="bank-save"
          onClick={saveBank}
        >
          Save bank…
        </button>
        <button
          type="button"
          className="secondary"
          data-ui="bank-load"
          onClick={loadBank}
        >
          Load bank…
        </button>
        <button
          type="button"
          className="secondary"
          disabled={shipped}
          onClick={resetBank}
        >
          Restore factory bank
        </button>
        <span className="info">{bankSummary(snap.bank, DEFAULT_BANK_IDS)}</span>
      </div>
    </Panel>
  )
}
