import React from 'react'
import { TRANSPOSE_CENTER, TUNING_CENTER } from '../enums'
import { CENTS_PER_COUNT } from '../utils/pitchModel'
import { bendDisplay, fmtCents, fmtHz, noteName } from './format'
import {
  centsOffset,
  freqHz,
  type MonitorState,
  NUM_VOICES,
  pitchDevCents,
  type VoicesFrame,
} from './frames'

export const VoicesPanel = ({
  voices,
  st,
}: {
  voices: VoicesFrame | null
  st: MonitorState | null
}) => (
  <div className="voices">
    <h5>Voices</h5>
    <div className="cells">
      {Array.from({ length: NUM_VOICES }, (_, i) => {
        const lit = voices?.gates[i] ?? false
        // v2 frames carry the voice's FINAL pitch CV: everything
        // non-MIDI (analog CV, tune, transpose, bend, mode intervals)
        // shows up as a cents offset from the MIDI base note
        const vcv = voices?.cvs?.[i]
        const cents =
          voices && vcv !== undefined ? centsOffset(vcv, voices.notes[i]) : null
        return (
          <span
            // voices are positional (0..5), the index IS the identity
            // biome-ignore lint/suspicious/noArrayIndexKey: fixed-slot strip
            key={i}
            className={lit ? 'cell lit' : 'cell'}
            title={`voice ${i}${voices ? ` — note ${voices.notes[i]}${vcv !== undefined ? ` cv ${vcv}` : ''}${lit ? ' (gated)' : ''}` : ''}`}
          >
            <span className="vn">{i}</span>
            <span className="nn">
              {voices ? noteName(voices.notes[i]) : '—'}
            </span>
            {vcv !== undefined && cents !== null && (
              <>
                <span className="hz">{fmtHz(freqHz(vcv))}</span>
                <span className={Math.abs(cents) < 3 ? 'cents' : 'cents shift'}>
                  {fmtCents(cents)}
                </span>
              </>
            )}
          </span>
        )
      })}
    </div>
    {st && (
      <div className="decomp">
        <span className="lbl">pitch breakdown (common to all voices):</span>{' '}
        pitch {fmtCents(pitchDevCents(st.pitchRaw, st.pitchRest))} | tune{' '}
        {fmtCents((st.tu - TUNING_CENTER) * CENTS_PER_COUNT)} | transpose{' '}
        {`${st.tr - TRANSPOSE_CENTER >= 0 ? '+' : ''}${st.tr - TRANSPOSE_CENTER}st`}{' '}
        | bend {bendDisplay(st.bend)}
      </div>
    )}
  </div>
)
