import React from 'react'
import { useSnapshot } from 'valtio'
import { AlgorithmView } from './algorithm'
import { PreviewButton } from './audio/PreviewButton'
import { CardActions } from './card-actions'
import { EnvelopeView } from './envelope'
import { addPending, dismissPending, shareUi } from './share-notice'
import { UserName } from './user-name'
import {
  CARRIER_OPS,
  OP_TO_DIGIT,
  OPERATOR_DISPLAY_ORDER,
} from './utils/carriers'

const CARD_PREVIEW = 'shared-card'
const COLS = [
  'mul',
  'tl',
  'ar',
  'd1',
  'sl',
  'd2',
  'rr',
  'det',
  'rs',
  'am',
] as const

// A shared instrument before it joins the library: hear it, see it, then decide.
const InstrumentCard = () => {
  const ui = useSnapshot(shareUi)
  const shared = ui.pending
  if (!shared) return null
  const inst = shared.instrument as Instrument
  const carriers = new Set(CARRIER_OPS[inst.al] ?? [])

  return (
    <div className="modal card">
      <div
        className="modal-content instrument-card"
        role="dialog"
        aria-label={`Shared instrument ${shared.name}`}
      >
        <header>
          <div>
            <div className="card-kicker">Shared instrument</div>
            <h2>
              <UserName name={shared.name} />
            </h2>
          </div>
          <PreviewButton
            id={CARD_PREVIEW}
            instrument={inst}
            className="card-action primary"
            label="Play"
          />
        </header>

        <div className="card-top">
          <AlgorithmView al={inst.al} />
          <dl className="card-channel">
            <dt>algorithm</dt>
            <dd>{inst.al}</dd>
            <dt>feedback</dt>
            <dd>{inst.fb}</dd>
            <dt>vibrato (fms)</dt>
            <dd>{inst.fms}</dd>
            <dt>tremolo (ams)</dt>
            <dd>{inst.ams}</dd>
          </dl>
        </div>

        <table className="card-ops">
          <thead>
            <tr>
              <th>op</th>
              <th></th>
              {COLS.map((c) => (
                <th key={c}>{c}</th>
              ))}
              <th>envelope</th>
            </tr>
          </thead>
          <tbody>
            {OPERATOR_DISPLAY_ORDER.map((op) => {
              const o = inst.operators[op]
              const carrier = carriers.has(op)
              return (
                <tr key={op} className={carrier ? 'carrier' : 'modulator'}>
                  <td className="op-digit">{OP_TO_DIGIT[op]}</td>
                  <td>
                    <span className={carrier ? 'op-role carrier' : 'op-role'}>
                      {carrier ? 'carrier' : 'mod'}
                    </span>
                  </td>
                  {COLS.map((c) => (
                    <td key={c}>{o[c]}</td>
                  ))}
                  <td className="op-env">
                    <EnvelopeView values={o} />
                  </td>
                </tr>
              )
            })}
          </tbody>
        </table>

        <CardActions
          actions={[{ label: 'Add to my library', onClick: addPending }]}
          onDismiss={dismissPending}
        />
      </div>
    </div>
  )
}

export default InstrumentCard
