/*
 * Live hardware monitor for the CV2612 module.
 * Reads the firmware's debug-build serial stream (through the Arduino Uno's
 * USB-serial, 38400 baud) via the WebSerial API and renders scrolling strip
 * charts, a live-values sidebar, an event log, a MIDI stimuli panel and a
 * guided factory checklist. Chrome only, over localhost or https.
 *
 * The stream mixes two encodings: plain ASCII debug lines (DBG_CV / DBG_MOD /
 * heartbeat / PATCH) and the binary DBG_STATE frame protocol (20Hz state
 * keyframes + deltas + events + per-voice snapshots). A FrameDemux splits
 * the raw byte stream into
 * both; frames feed the charts and live values, text lines keep flowing to
 * the line parsers and the event log. Charts prefer DBG_CV lines, then
 * DBG_STATE frames, then DBG_MOD lines; sparse sources render step/hold.
 */
import React, { useEffect, useRef, useState } from 'react'
import { MidiCommands } from '../enums'
import { HelpLink } from '../help-link'
import MidiIO from '../midi-io'
import { THEME } from '../theme.gen'
import { BRIDGE_BAUD, getSerial } from '../utils/serialBridge'
import { CalibrationMode } from './CalibrationMode'
import { ChartsPanel } from './ChartsPanel'
import { ChecklistPanel } from './ChecklistPanel'
import { modeName, QUANTIZE_NAMES } from './frames'
import { LivePatch } from './LivePatch'
import { LiveValues } from './LiveValues'
import { StimuliPanel } from './StimuliPanel'
import { useTelemetry } from './useTelemetry'
import { VoicesPanel } from './VoicesPanel'
import './monitor.sass'

const Monitor = ({ visible }: { visible: boolean }) => {
  const serialSupported = getSerial() !== undefined
  const [calMode, setCalMode] = useState(false)
  // leaving the Monitor closes the wizard, which puts the module's settings back
  useEffect(() => {
    if (!visible) setCalMode(false)
  }, [visible])
  const {
    conn,
    connError,
    log,
    telemetryEnabled,
    connect,
    disconnect,
    toggleTelemetry,
    pushLog,
    subscribeChk,
    subscribeWizard,
    getRestCents,
    getLatestNote,
    samplesRef,
    latestCvRef,
    latestModRef,
    latestStateRef,
    latestVoicesRef,
    latestPatchRef,
    patchChRef,
    heartbeatRef,
    bwRef,
    dropsTotalRef,
    lastDropRtRef,
    actRef,
  } = useTelemetry()
  const logBoxRef = useRef<HTMLDivElement | null>(null)

  // biome-ignore lint/correctness/useExhaustiveDependencies: log is the trigger; scroll after each new line renders
  useEffect(() => {
    const el = logBoxRef.current
    if (el) el.scrollTop = el.scrollHeight
  }, [log])

  const cv = latestCvRef.current
  const mod = latestModRef.current
  const st = latestStateRef.current
  const voices = latestVoicesRef.current
  const hb = heartbeatRef.current
  const hbAge = hb ? (performance.now() - hb.rt) / 1000 : null
  const rxRate = bwRef.current.rate
  const frameRate = bwRef.current.frameRate
  const dropsTotal = dropsTotalRef.current
  const dropsRecent =
    lastDropRtRef.current !== null &&
    performance.now() - lastDropRtRef.current < 10000

  return (
    <div className="monitor" style={{ display: visible ? undefined : 'none' }}>
      <nav className="monitor-bar">
        <HelpLink topic="monitor" />
        {conn === 'connected' ? (
          <button type="button" onClick={disconnect}>
            Disconnect
          </button>
        ) : (
          <button
            type="button"
            disabled={!serialSupported || conn === 'connecting'}
            onClick={connect}
          >
            Connect serial
          </button>
        )}
        <button
          type="button"
          className={telemetryEnabled ? 'active' : ''}
          disabled={conn !== 'connected' || MidiIO.getMidiOutName() === null}
          onClick={toggleTelemetry}
          title={
            MidiIO.getMidiOutName() === null
              ? 'no MIDI output; pick one in the Editor tab'
              : `toggle the module telemetry stream (CC${MidiCommands.TOGGLE_DEBUG})`
          }
        >
          Telemetry {telemetryEnabled ? 'ON' : 'OFF'}
        </button>
        <button
          type="button"
          className={calMode ? 'active' : ''}
          disabled={conn !== 'connected'}
          onClick={() => setCalMode((v) => !v)}
          title="guided calibration + verification wizard"
        >
          Calibrate module
        </button>
        <span className={`status ${conn}`}>
          {conn === 'connected'
            ? `● connected ${BRIDGE_BAUD}`
            : conn === 'connecting'
              ? '○ connecting…'
              : conn === 'error'
                ? '✕ error'
                : '○ disconnected'}
        </span>
        <span>loop: {hb ? `${hb.loopRate}/s` : '—'}</span>
        <span>
          mode: {cv ? `[${cv.mode}]` : st ? `[${modeName(st.mode)}]` : '—'}
        </span>
        {/* quantize is silently toggleable on the hardware (phantom SCK
            clicks persist it to EEPROM) — keep it always visible */}
        <span
          className={`q-badge${st?.quantize ? ' on' : ''}`}
          title={
            st
              ? `quantize: ${QUANTIZE_NAMES[st.quantize] ?? st.quantize}`
              : 'quantize: waiting for keyframe'
          }
        >
          Q
        </span>
        <span>
          heartbeat: {hbAge !== null ? `${hbAge.toFixed(1)}s ago` : '—'}
        </span>
        <span>
          rx: {conn === 'connected' ? `${Math.round(rxRate)} B/s` : '—'}
        </span>
        <span>
          frames: {conn === 'connected' ? `${Math.round(frameRate)}/s` : '—'}
        </span>
        <span style={dropsRecent ? { color: THEME.red } : undefined}>
          drops: {conn === 'connected' ? dropsTotal : '—'}
        </span>
      </nav>
      {conn === 'connected' && MidiIO.getMidiOutName() === null && (
        <p className="hint warn">
          ⚠ No MIDI output selected — the module can't be switched into
          telemetry mode. Pick a MIDI Out in the Editor tab, then reconnect.
        </p>
      )}
      {!serialSupported && (
        <p className="hint">
          WebSerial unavailable; use Chrome (or Edge) and serve the app over
          localhost or https.
        </p>
      )}
      {conn === 'error' && connError !== '' && (
        <p className="hint">
          {connError}; is the port held by another process (cat, another tab)?
          There can be only ONE owner of the port.
        </p>
      )}
      {calMode && (
        <CalibrationMode
          subscribe={subscribeWizard}
          getCents={getRestCents}
          serialConnected={conn === 'connected'}
          noOut={MidiIO.getMidiOutName() === null}
          pushLog={pushLog}
          onExit={() => setCalMode(false)}
        />
      )}
      <StimuliPanel visible={visible} />
      <VoicesPanel voices={voices} st={st} />
      <LivePatch channels={patchChRef.current} />
      <div className="monitor-body">
        <ChartsPanel
          samplesRef={samplesRef}
          visible={visible}
          legendSample={{ rt: 0, cv, mod, st }}
        />
        <LiveValues
          cv={cv}
          mod={mod}
          st={st}
          patchText={latestPatchRef.current}
          activity={actRef.current}
        />
      </div>
      <ChecklistPanel
        subscribe={subscribeChk}
        getLatestNote={getLatestNote}
        serialConnected={conn === 'connected'}
      />
      <div className="event-log" ref={logBoxRef}>
        {log.length === 0 ? (
          <p className="hint">event log empty; connect the serial…</p>
        ) : (
          log.map((e) => (
            <div key={e.key}>
              <span className="t">{e.t !== null ? e.t : '·'}</span>
              {e.text}
            </div>
          ))
        )}
      </div>
    </div>
  )
}

export default Monitor
