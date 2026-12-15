// canned MIDI setups + notes/bend, watched live on the charts
import React, { useEffect, useRef, useState } from 'react'
import MidiIO from '../midi-io'
import { noteName } from './format'
import {
  noteOff,
  noteOn,
  type Runner,
  runBendRamp,
  runNoteSweep,
  sendCleanState,
  sendSinePatch,
  TEST_NOTE_DEFAULT,
} from './stimuli'
export const StimuliPanel = () => {
  const [, setTick] = useState(0)
  const [note, setNote] = useState(TEST_NOTE_DEFAULT)
  const [held, setHeld] = useState(false)
  const [sweepNote, setSweepNote] = useState<number | null>(null)
  const [sweeping, setSweeping] = useState(false)
  const [bending, setBending] = useState(false)
  const heldNoteRef = useRef<number | null>(null)
  const sweepRef = useRef<Runner | null>(null)
  const bendRef = useRef<Runner | null>(null)

  // re-render when MIDI outputs change so the output name stays fresh
  useEffect(
    () => MidiIO.sub('midiStateChanged', () => setTick((v) => v + 1)),
    [],
  )

  // stop everything on unmount
  useEffect(
    () => () => {
      sweepRef.current?.cancel()
      bendRef.current?.cancel()
      if (heldNoteRef.current !== null) noteOff(heldNoteRef.current)
    },
    [],
  )

  const outName = MidiIO.getMidiOutName()
  const noOut = outName === null

  const toggleNote = () => {
    if (heldNoteRef.current !== null) {
      noteOff(heldNoteRef.current)
      heldNoteRef.current = null
      setHeld(false)
    } else {
      noteOn(note)
      heldNoteRef.current = note
      setHeld(true)
    }
  }

  const toggleSweep = () => {
    if (sweepRef.current) {
      sweepRef.current.cancel()
      sweepRef.current = null
      setSweeping(false)
      return
    }
    setSweeping(true)
    sweepRef.current = runNoteSweep((n) => {
      setSweepNote(n)
      if (n === null) {
        sweepRef.current = null
        setSweeping(false)
      }
    })
  }

  const startBend = () => {
    if (bendRef.current) return
    setBending(true)
    bendRef.current = runBendRamp(() => {
      bendRef.current = null
      setBending(false)
    })
  }

  return (
    <div className="stimuli">
      <h5>MIDI stimuli</h5>
      <div className="row-btns">
        <button type="button" disabled={noOut} onClick={sendCleanState}>
          Clean state
        </button>
        <button type="button" disabled={noOut} onClick={sendSinePatch}>
          Sine patch
        </button>
        <label>
          note
          <input
            className="note"
            type="number"
            min={0}
            max={127}
            value={note}
            disabled={held}
            onChange={(ev) => {
              const v = Number(ev.target.value)
              if (Number.isInteger(v) && v >= 0 && v <= 127) setNote(v)
            }}
          />
          <span className="note-name">{noteName(note)}</span>
        </label>
        <button
          type="button"
          className={held ? 'active' : ''}
          disabled={noOut}
          onClick={toggleNote}
        >
          {held ? '◼ Note off' : '▶ Test note'}
        </button>
        <button
          type="button"
          className={sweeping ? 'active' : ''}
          disabled={noOut}
          onClick={toggleSweep}
        >
          {sweeping ? `◼ Sweep (${sweepNote ?? '·'})` : '▶ Note sweep'}
        </button>
        <button type="button" disabled={noOut || bending} onClick={startBend}>
          {bending ? '… bend' : '▶ Bend ramp'}
        </button>
        <span className="out-hint">
          {noOut
            ? 'no MIDI output; pick one in the Editor tab'
            : `→ ${outName}`}
        </span>
      </div>
    </div>
  )
}
