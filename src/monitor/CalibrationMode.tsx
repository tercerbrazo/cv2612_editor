/*
 * Guided "Calibration mode" view for the Monitor. A full-screen wizard that
 * walks the operator through capturing the rests AND verifying the module, with
 * every ✓ derived live from telemetry (not from the operator clicking "done").
 * All decision logic lives in calWizard.ts (unit-tested); this file is
 * the view + the MIDI it sends.
 */
import React, { useEffect, useRef, useState } from 'react'
import MidiIO from '../midi-io'
import { MidiCommands } from '../utils/midiCommands.gen'
import { PlayModeEnum } from '../utils/playModes.gen'
import { settingCC } from '../utils/settingsCC'
import {
  CAPTURE_RESTS_VALUE,
  EFFECT_TIMEOUT_MS,
  pitchRestCheck,
  rawAtCapture,
  restCheckText,
} from './calibration.ts'
import {
  emptyJackProbe,
  emptySpan,
  evalCapturePrecheck,
  inTune,
  type JackProbe,
  jackProbeOk,
  observeJack,
  reachedOctave,
  type Span,
  spanSemitones,
  trackSpan,
  WIZARD_STEPS,
  type WizSample,
  type WizStepId,
} from './calWizard.ts'
import {
  noteOff,
  noteOn,
  restoreCleanState,
  sendCaptureRests,
  sendCleanState,
} from './stimuli'

const A4_NOTE = 69

type CaptureState = {
  sentAt: number
  raw: number | null
}

const CheckRow = ({
  ok,
  label,
  value,
}: {
  ok: boolean
  label: string
  value?: string
}) => (
  <div className={ok ? 'cal-check ok' : 'cal-check bad'}>
    <span className="st">{ok ? '✔' : '✘'}</span>
    <span className="name">{label}</span>
    {value !== undefined && <span className="val">{value}</span>}
  </div>
)

export const CalibrationMode = ({
  subscribe,
  getCents,
  serialConnected,
  noOut,
  pushLog,
  onExit,
}: {
  subscribe: (fn: (s: WizSample) => void) => () => void
  getCents: () => number | null
  serialConnected: boolean
  noOut: boolean
  pushLog: (t: number | null, msg: string) => void
  onExit: () => void
}) => {
  const [idx, setIdx] = useState(0)
  const idxRef = useRef(0)
  idxRef.current = idx
  const step = WIZARD_STEPS[idx]

  const samplesRef = useRef<WizSample[]>([])
  const spanYRef = useRef<Span>(emptySpan())
  const spanZRef = useRef<Span>(emptySpan())
  const jackRef = useRef<{ x: JackProbe; y: JackProbe; z: JackProbe }>({
    x: emptyJackProbe(),
    y: emptyJackProbe(),
    z: emptyJackProbe(),
  })
  const [capture, setCapture] = useState<CaptureState | null>(null)
  const [pass, setPass] = useState<Record<string, boolean | null>>({})
  const [, setTick] = useState(0)
  const a4HeldRef = useRef(false)
  // the settings below are the editor's again once the wizard closes, however it closes
  const changedRef = useRef(false)
  useEffect(
    () => () => {
      if (a4HeldRef.current) noteOff(A4_NOTE)
      if (changedRef.current) restoreCleanState()
    },
    [],
  )

  // live telemetry feed: buffer samples and update the active step's trackers
  useEffect(
    () =>
      subscribe((s) => {
        const buf = samplesRef.current
        buf.push(s)
        // keep ~3s at 20Hz
        if (buf.length > 80) buf.splice(0, buf.length - 80)
        const id = WIZARD_STEPS[idxRef.current].id
        if (id === 'sweepY')
          spanYRef.current = trackSpan(spanYRef.current, s.modY)
        else if (id === 'sweepZ')
          spanZRef.current = trackSpan(spanZRef.current, s.modZ)
        else if (id === 'jacks') {
          const j = jackRef.current
          j.x = observeJack(j.x, s.xConn)
          j.y = observeJack(j.y, s.yConn)
          j.z = observeJack(j.z, s.zConn)
        }
      }),
    [subscribe],
  )

  // ~5Hz re-render so live checks refresh without a frame-rate storm
  useEffect(() => {
    const t = setInterval(() => setTick((n) => n + 1), 200)
    return () => clearInterval(t)
  }, [])

  // entering a step prepares its side (mode + fresh trackers)
  useEffect(() => {
    const id = WIZARD_STEPS[idx].id
    const setPlayMode = (mode: number) => {
      changedRef.current = true
      MidiIO.sendCC(...settingCC('PLAY_MODE', mode))
    }
    if (WIZARD_STEPS[idx].cleanState) {
      changedRef.current = true
      sendCleanState()
    }
    // leaving the tuning step: stop the held reference note
    if (id !== 'tuning' && a4HeldRef.current) {
      noteOff(A4_NOTE)
      a4HeldRef.current = false
    }
    if (id === 'sweepY') {
      spanYRef.current = emptySpan()
      setPlayMode(PlayModeEnum.DUO)
    } else if (id === 'sweepZ') {
      spanZRef.current = emptySpan()
      setPlayMode(PlayModeEnum.TRIO)
    } else if (id === 'jacks') {
      jackRef.current = {
        x: emptyJackProbe(),
        y: emptyJackProbe(),
        z: emptyJackProbe(),
      }
    }
  }, [idx])

  const now =
    typeof performance !== 'undefined' ? performance.now() : Date.now()
  const restCheck =
    capture && pitchRestCheck(capture.sentAt, capture.raw, samplesRef.current)
  const restTimedOut =
    restCheck?.kind === 'waiting' &&
    capture !== null &&
    now - capture.sentAt > EFFECT_TIMEOUT_MS
  const pre = evalCapturePrecheck(samplesRef.current, now)
  const yOct = reachedOctave(spanYRef.current)
  const zOct = reachedOctave(spanZRef.current)
  const jacks = jackRef.current
  const cents = getCents()

  // what the summary records: a real telemetry-derived pass for each step
  // null = could not be measured: never shown or counted as a pass
  const verified = (id: WizStepId): boolean | null => {
    switch (id) {
      case 'prepare':
        return true // setup step: its rows are guidance, never a gate
      case 'capture':
        return restCheck?.kind === 'unverifiable'
          ? null
          : restCheck?.kind === 'match'
      case 'jacks':
        return (
          jackProbeOk(jacks.x) && jackProbeOk(jacks.y) && jackProbeOk(jacks.z)
        )
      case 'sweepY':
        return yOct
      case 'sweepZ':
        return zOct
      case 'tuning':
        return inTune(cents)
      case 'done':
        return true
    }
  }

  // No step blocks on a module reading. An uncalibrated module reports phantom
  // jacks (the state calibration fixes), so gating on them traps exactly the
  // module that needs calibrating. Every step is advanceable; its live check is
  // guidance and the summary records the truth. Capture only waits for its own
  // command to be sent and settle (or time out), never for a module condition.
  const canAdvance = (id: WizStepId): boolean => {
    if (id === 'capture')
      return restCheck != null && (restCheck.kind !== 'waiting' || restTimedOut)
    return true
  }

  const doCapture = () => {
    const raw = rawAtCapture(samplesRef.current, now)
    sendCaptureRests()
    pushLog(
      null,
      `CC${MidiCommands.SET_CALIBRATION_STEP} val ${CAPTURE_RESTS_VALUE} sent (capture rests)`,
    )
    setCapture({ sentAt: now, raw })
  }

  const advance = () => {
    setPass((p) => ({ ...p, [step.id]: verified(step.id) }))
    if (idx < WIZARD_STEPS.length - 1) setIdx(idx + 1)
  }

  const holdA4 = () => {
    if (a4HeldRef.current) {
      noteOff(A4_NOTE)
      a4HeldRef.current = false
    } else {
      noteOn(A4_NOTE)
      a4HeldRef.current = true
    }
    setTick((n) => n + 1)
  }

  const ySemi = spanSemitones(spanYRef.current)
  const zSemi = spanSemitones(spanZRef.current)
  const fmtRange = (s: { lo: number; hi: number }) =>
    `${s.lo.toFixed(1)}..${s.hi >= 0 ? '+' : ''}${s.hi.toFixed(1)} semitones`

  return (
    <div className="cal-mode">
      <div className="cal-mode-head">
        <strong>Calibration mode</strong>
        <span className="cal-progress">
          step {idx + 1}/{WIZARD_STEPS.length}
        </span>
        <button type="button" className="cal-exit" onClick={onExit}>
          Exit
        </button>
      </div>

      {!serialConnected && (
        <p className="cal-hint warn">
          Connect the telemetry (Connect serial) to see the checks.
        </p>
      )}

      <ol className="cal-stepline">
        {WIZARD_STEPS.map((s, i) => (
          <li
            key={s.id}
            className={
              i === idx
                ? 'now'
                : pass[s.id]
                  ? 'done'
                  : i < idx
                    ? 'done'
                    : 'todo'
            }
          >
            {s.title}
          </li>
        ))}
      </ol>

      <div className="cal-step">
        <h4>{step.title}</h4>
        <p className="cal-hint">{step.hint}</p>

        {step.id === 'prepare' && (
          <div className="cal-checks">
            <p className="cal-hint">
              Unplug the 4 CVs and center the 3 trimmers. An uncalibrated module
              can show jacks as "connected" with no cable: that is normal and
              does not block — calibration fixes it.
            </p>
            <CheckRow
              ok={pre.jacksOk}
              label="jacks (module reading)"
              value={
                !pre.latest
                  ? 'no data'
                  : pre.jacksOk
                    ? 'unplugged'
                    : 'cable detected — normal when uncalibrated'
              }
            />
            <CheckRow
              ok={pre.centered}
              label="trimmers centered"
              value={
                pre.latest
                  ? `aX/aY/aZ ${pre.latest.ax}/${pre.latest.ay}/${pre.latest.az}`
                  : '—'
              }
            />
            <CheckRow
              ok={pre.quiet}
              label="everything still (pp ≤2 over 2s)"
              value={
                pre.pp
                  ? `P:${pre.pp.pitch} X/Y/Z:${pre.pp.x}/${pre.pp.y}/${pre.pp.z}`
                  : '—'
              }
            />
          </div>
        )}

        {step.id === 'capture' && (
          <div className="cal-checks">
            <button
              type="button"
              disabled={noOut || !serialConnected || capture !== null}
              onClick={doCapture}
            >
              ▶ Capture rest
            </button>
            {capture && (
              <CheckRow
                ok={restCheck?.kind === 'match'}
                label="stored pitch rest = input"
                value={
                  restTimedOut
                    ? 'no keyframe since the capture: is the telemetry on?'
                    : restCheck
                      ? restCheckText(restCheck)
                      : '—'
                }
              />
            )}
          </div>
        )}

        {step.id === 'jacks' && (
          <div className="cal-checks">
            {(['x', 'y', 'z'] as const).map((ax) => (
              <CheckRow
                key={ax}
                ok={jackProbeOk(jacks[ax])}
                label={`axis ${ax.toUpperCase()}: plug and unplug`}
                value={`${jacks[ax].sawConnected ? 'plugged ✓' : 'plug…'} · ${
                  jacks[ax].sawDisconnected ? 'unplugged ✓' : 'unplug…'
                }`}
              />
            ))}
          </div>
        )}

        {step.id === 'sweepY' && (
          <div className="cal-checks">
            <CheckRow
              ok={yOct}
              label="Y reaches ±1 octave"
              value={`modY ${spanYRef.current.min}..${spanYRef.current.max} (${fmtRange(ySemi)})`}
            />
          </div>
        )}

        {step.id === 'sweepZ' && (
          <div className="cal-checks">
            <CheckRow
              ok={zOct}
              label="Z reaches ±1 octave"
              value={`modZ ${spanZRef.current.min}..${spanZRef.current.max} (${fmtRange(zSemi)})`}
            />
          </div>
        )}

        {step.id === 'tuning' && (
          <div className="cal-checks">
            <button
              type="button"
              disabled={noOut || !serialConnected}
              onClick={holdA4}
            >
              {a4HeldRef.current ? '■ Release A4' : '▶ Play A4'}
            </button>
            <CheckRow
              ok={inTune(cents)}
              label="A4 in tune (±15 cents)"
              value={
                cents != null ? `${cents.toFixed(0)} cents` : '— (no voices)'
              }
            />
          </div>
        )}

        {step.id === 'done' && (
          <div className="cal-summary">
            {WIZARD_STEPS.filter((s) => s.id !== 'done').map((s) => (
              <CheckRow
                key={s.id}
                ok={pass[s.id] === true}
                label={s.title}
                value={pass[s.id] === null ? 'not verified' : undefined}
              />
            ))}
            <p className="cal-hint">
              {WIZARD_STEPS.filter((s) => s.id !== 'done').every(
                (s) => pass[s.id],
              )
                ? '✅ module verified'
                : 'some steps are red — check above'}
            </p>
          </div>
        )}
      </div>

      <div className="row-btns cal-nav">
        {idx > 0 && step.id !== 'done' && (
          <button type="button" onClick={() => setIdx(idx - 1)}>
            ◀ Back
          </button>
        )}
        {step.id === 'done' ? (
          <button type="button" onClick={onExit}>
            Finish
          </button>
        ) : (
          <button
            type="button"
            className="cal-next"
            disabled={!canAdvance(step.id)}
            onClick={advance}
          >
            Next ▶
          </button>
        )}
      </div>
    </div>
  )
}
