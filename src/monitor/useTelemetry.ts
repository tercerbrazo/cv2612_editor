/*
 * Serial telemetry from the debug bridge: owns the port, splits frames from
 * text lines, keeps the latest values in refs and queues the event log.
 */

import { useCallback, useEffect, useRef, useState } from 'react'
import MidiIO from '../midi-io'
import { errorText } from '../utils/errorText'
import { EVENT_INSTRUMENT, EVENT_RESTORE } from '../utils/fwProtocol.gen'
import {
  BRIDGE_BAUD,
  claimBridge,
  getSerial,
  openBridgePort,
  releaseBridge,
  type SerialPortLike,
} from '../utils/serialBridge'
import type { ChkSample, ChkSubscribe } from './ChecklistPanel'
import type { WizSample } from './calWizard'
import { type Sample, WINDOW_MS } from './charts'
import { instrumentName } from './format'
import {
  centsOffset,
  EVENT_KINDS,
  FIELD_BITS,
  FrameDemux,
  type MonitorState,
  modeName,
  NUM_VOICES,
  type ParsedFrame,
  type PatchFrame,
  SLOT_NAMES,
  unpackInstrumentEvent,
  type VoicesFrame,
} from './frames'
import { fwSeen } from './fwSeen'
import { type CvLine, type ModLine, parseLine } from './parsers'
import { sendToggleDebug } from './stimuli'

const MAX_LOG = 200

type ConnState = 'idle' | 'connecting' | 'connected' | 'error'
type LogEntry = { key: number; t: number | null; text: string }

export const useTelemetry = () => {
  const [conn, setConn] = useState<ConnState>('idle')
  const [connError, setConnError] = useState('')
  const [log, setLog] = useState<LogEntry[]>([])
  const [, setTick] = useState(0) // throttled re-render of live values
  // flips CC114 (val 1/0); tracks the last command sent (the firmware has no readback)
  const [telemetryEnabled, setTelemetryEnabled] = useState(false)
  // keep the "no MIDI output" state fresh when the user picks an output
  useEffect(
    () => MidiIO.sub('midiStateChanged', () => setTick((v) => v + 1)),
    [],
  )

  const samplesRef = useRef<Sample[]>([])
  const latestCvRef = useRef<CvLine | null>(null)
  const latestModRef = useRef<ModLine | null>(null)
  const latestStateRef = useRef<MonitorState | null>(null)
  const latestVoicesRef = useRef<VoicesFrame | null>(null)
  const latestPatchRef = useRef<string | null>(null)
  // latest 'P' frame per channel + arrival time, for the "Live patch" panel
  const patchChRef = useRef<({ f: PatchFrame; rt: number } | null)[]>(
    Array.from({ length: NUM_VOICES }, () => null),
  )
  const heartbeatRef = useRef<{ rt: number; loopRate: number } | null>(null)
  const prevModeRef = useRef<string | null>(null)
  const prevNoteRef = useRef<number | null>(null)
  // last known jack state per axis, for connect/disconnect log entries
  const prevJackRef = useRef<{ x: boolean; y: boolean; z: boolean } | null>(
    null,
  )
  // last known raw button/gate state (jackFlags bits 3/4), for edge log
  // entries — button edges make SCK phantom clicks visible with timestamps
  const prevBtnGateRef = useRef<{ button: boolean; gate: boolean } | null>(null)
  // last known trimmer wiper-open state (jackFlags bits 5-7), for the
  // "trimmer aX disconnected (wiper open)" / "reconnected" log entries
  const prevTrimOpenRef = useRef<{
    ax: boolean
    ay: boolean
    az: boolean
  } | null>(null)
  // per-field timestamp of the last change (from state-frame bitmasks),
  // drives the activity dots in the STATE panel
  const actRef = useRef<Record<string, number>>({})
  const chkSubsRef = useRef<Set<(s: ChkSample) => void>>(new Set())
  const wizSubsRef = useRef<Set<(s: WizSample) => void>>(new Set())
  const logQueueRef = useRef<LogEntry[]>([])
  const logKeyRef = useRef(0)
  const keepReadingRef = useRef(false)
  const portRef = useRef<SerialPortLike | null>(null)
  const readerRef = useRef<ReadableStreamDefaultReader<Uint8Array> | null>(null)
  const rxBytesRef = useRef(0) // total bytes received over serial
  const rxFramesRef = useRef(0) // total K+D state frames decoded
  // bytes/s + state-frames/s over ~1s windows; lastT/lastBytes/lastFrames
  // are (re)seeded at connect time so the first window isn't diluted by
  // the idle time since page load
  const bwRef = useRef({
    lastBytes: 0,
    lastFrames: 0,
    lastT: 0,
    rate: 0,
    frameRate: 0,
  })
  // firmware dropCount is "drops since last keyframe" — accumulate a session
  // total here and remember when the last non-zero delta arrived (for the
  // red highlight on recent drops)
  const dropsTotalRef = useRef(0)
  const lastDropRtRef = useRef<number | null>(null)

  // stable identity: consumers keep it in effect dependency lists
  const pushLog = useCallback((t: number | null, text: string) => {
    logQueueRef.current.push({ key: logKeyRef.current++, t, text })
    if (logQueueRef.current.length > MAX_LOG)
      logQueueRef.current = logQueueRef.current.slice(-MAX_LOG)
  }, [])

  const pushSample = (sample: Sample) => {
    const samples = samplesRef.current
    samples.push(sample)
    const cutoff = sample.rt - WINDOW_MS - 2000
    while (samples.length > 0 && samples[0].rt < cutoff) samples.shift()
  }

  const notifyChecklist = (s: ChkSample) => {
    for (const fn of chkSubsRef.current) fn(s)
  }

  const notifyWizard = (s: WizSample) => {
    for (const fn of wizSubsRef.current) fn(s)
  }

  // log jack connect/disconnect transitions (from CV lines or state frames)
  // and stamp the axis as active so its dot lights up
  const trackJacks = (x: boolean, y: boolean, z: boolean, rt: number) => {
    const prev = prevJackRef.current
    if (prev) {
      const axes: [string, boolean, boolean][] = [
        ['X', prev.x, x],
        ['Y', prev.y, y],
        ['Z', prev.z, z],
      ]
      for (const [name, was, is] of axes) {
        if (was !== is) {
          pushLog(null, `${name} ${is ? 'connected' : 'disconnected'}`)
          actRef.current[name.toLowerCase()] = rt
        }
      }
    }
    prevJackRef.current = { x, y, z }
  }

  // log raw button/gate edges (jackFlags bits 3/4, sampled at the 20Hz
  // delta cadence). The firmware's noteOn/noteOff 'E' events track voice-0
  // gating (MIDI included), not the raw gate input line, so gate edges get
  // their own entries here; button edges surface SCK phantom clicks.
  const trackBtnGate = (button: boolean, gate: boolean, rt: number) => {
    const prev = prevBtnGateRef.current
    if (prev) {
      if (prev.button !== button) {
        pushLog(null, button ? 'button pressed' : 'button released')
        actRef.current.button = rt
      }
      if (prev.gate !== gate) {
        pushLog(null, gate ? 'gate high' : 'gate low')
        actRef.current.gate = rt
      }
    }
    prevBtnGateRef.current = { button, gate }
  }

  // log trimmer wiper-open transitions (jackFlags bits 5-7): the firmware's
  // ADC charge probe flags a pot whose wiper is physically disconnected
  // (dying pot / CW-rail dead zone) — instant diagnosis from the log
  const trackTrimOpen = (ax: boolean, ay: boolean, az: boolean, rt: number) => {
    const prev = prevTrimOpenRef.current
    if (prev) {
      const axes = [
        ['aX', 'ax', prev.ax, ax],
        ['aY', 'ay', prev.ay, ay],
        ['aZ', 'az', prev.az, az],
      ] as const
      for (const [name, act, was, is] of axes) {
        if (was !== is) {
          pushLog(
            null,
            is
              ? `trimmer ${name} disconnected (wiper open)`
              : `trimmer ${name} reconnected`,
          )
          actRef.current[act] = rt
        }
      }
    }
    prevTrimOpenRef.current = { ax, ay, az }
  }

  const handleLine = (line: string) => {
    const p = parseLine(line)
    if (!p) return
    const rt = performance.now()
    switch (p.type) {
      case 'cv': {
        latestCvRef.current = p
        pushSample({ rt, cv: p, mod: null, st: null })
        trackJacks(p.xConn, p.yConn, p.zConn, rt)
        notifyChecklist({
          ax: p.ax,
          ay: p.ay,
          az: p.az,
          k: p.k,
          pitchRaw: p.pitchRaw,
          note: p.note,
        })
        if (p.mode !== prevModeRef.current) {
          pushLog(p.t, `mode → [${p.mode}]`)
          prevModeRef.current = p.mode
        }
        if (p.note !== prevNoteRef.current) {
          pushLog(p.t, `note → ${p.note}`)
          prevNoteRef.current = p.note
        }
        break
      }
      case 'mod':
        latestModRef.current = p
        pushSample({ rt, cv: null, mod: p, st: null })
        notifyChecklist({
          ax: p.ax,
          ay: p.ay,
          az: p.az,
          k: p.k,
          pitchRaw: null,
          note: null,
        })
        break
      case 'patch': {
        const text = p.pairs.map(([a, b]) => `${a}/${b}`).join(' ')
        latestPatchRef.current = text
        pushLog(null, `PATCH TL0/TL3: ${text}`)
        break
      }
      case 'heartbeat':
        heartbeatRef.current = { rt, loopRate: p.loopRate }
        pushLog(p.t, `heartbeat loop:${p.loopRate}/s`)
        break
      case 'raw':
        pushLog(null, p.text)
        break
    }
  }

  // DBG_STATE binary frames: state keyframes/deltas at ~20Hz plus events.
  // Every state frame becomes a chart sample (same shape as CV/MOD lines).
  const handleFrame = (f: ParsedFrame) => {
    const rt = performance.now()
    if (f.type === 'event') {
      if (f.kind === EVENT_INSTRUMENT) {
        // config-mode instrument load: the slot and the dial position
        const { slot, instrument } = unpackInstrumentEvent(f.value)
        const name = instrumentName(instrument)
        pushLog(
          null,
          `instrument ${name !== null ? `${name} (${instrument})` : instrument} → scene ${SLOT_NAMES[slot]}`,
        )
        return
      }
      if (f.kind === EVENT_RESTORE) {
        // config-mode dial position 0: slot reloaded from EEPROM (undo)
        pushLog(
          null,
          `scene ${SLOT_NAMES[f.value % SLOT_NAMES.length]} restored from EEPROM`,
        )
        return
      }
      const kind = EVENT_KINDS[f.kind] ?? `event#${f.kind}`
      pushLog(
        null,
        kind === 'modeChange'
          ? `event ${kind} → [${modeName(f.value)}]`
          : `event ${kind} ${f.value}`,
      )
      return
    }
    if (f.type === 'voices') {
      // per-voice note+gate snapshot — feeds the Voices strip only
      latestVoicesRef.current = f
      return
    }
    if (f.type === 'patch') {
      // rotating channel_t snapshot: feeds the "Live patch" panel only
      patchChRef.current[f.channel] = { f, rt }
      return
    }
    const st = f.state
    latestStateRef.current = st
    if (st.fwVersion !== null && fwSeen.version !== st.fwVersion)
      fwSeen.version = st.fwVersion
    rxFramesRef.current++
    // stamp every field this frame changed (delta bitmask / keyframe diff)
    for (const [name, bit] of Object.entries(FIELD_BITS)) {
      if (f.changed & (1 << bit)) actRef.current[name] = rt
    }
    trackJacks(st.xConn, st.yConn, st.zConn, rt)
    trackBtnGate(st.button, st.gate, rt)
    trackTrimOpen(st.axOpen, st.ayOpen, st.azOpen, rt)
    if (f.frame === 'K' && st.dropCount > 0) {
      dropsTotalRef.current += st.dropCount
      lastDropRtRef.current = rt
    }
    pushSample({ rt, cv: null, mod: null, st })
    notifyChecklist({
      ax: st.ax,
      ay: st.ay,
      az: st.az,
      k: st.k,
      pitchRaw: st.pitchRaw,
      note: st.note,
    })
    notifyWizard({
      rt,
      pitchRaw: st.pitchRaw,
      pitchRest: st.pitchRest,
      x: st.x,
      y: st.y,
      z: st.z,
      xConn: st.xConn,
      yConn: st.yConn,
      zConn: st.zConn,
      ax: st.ax,
      ay: st.ay,
      az: st.az,
      modY: st.modY,
      modZ: st.modZ,
    })
    // keyframes carry loopRate — keep the heartbeat fresh without log spam
    heartbeatRef.current = { rt, loopRate: st.loopRate }
    const mn = modeName(st.mode)
    if (mn !== prevModeRef.current) {
      pushLog(null, `mode → [${mn}]`)
      prevModeRef.current = mn
    }
    // note changes are NOT diff-logged here: the firmware already emits
    // explicit noteOn/noteOff 'E' event frames (logged above) and the STATE
    // panel shows the current note live — a diff-log would double-report
  }

  const subscribeChk = useCallback<ChkSubscribe>((fn) => {
    chkSubsRef.current.add(fn)
    return () => {
      chkSubsRef.current.delete(fn)
    }
  }, [])

  const subscribeWizard = useCallback((fn: (s: WizSample) => void) => {
    wizSubsRef.current.add(fn)
    return () => {
      wizSubsRef.current.delete(fn)
    }
  }, [])

  // voice-0 resting cents offset from the latest v2 voices frame — the
  // signal the calibration panel watches to confirm the firmware applied
  // the captured rests (all voices share the analog-CV pitch component)
  const getRestCents = useCallback(() => {
    const v = latestVoicesRef.current
    const cv0 = v?.cvs?.[0]
    return v && cv0 !== undefined ? centsOffset(cv0, v.notes[0]) : null
  }, [])

  const getLatestNote = useCallback(
    () => latestCvRef.current?.note ?? latestStateRef.current?.note ?? null,
    [],
  )

  const readLoop = async (initialPort: SerialPortLike) => {
    // one demux per connection: binary frames and ASCII lines split here
    const demux = new FrameDemux()
    let sawData = false
    let sawFrame = false
    let port: SerialPortLike | null = initialPort
    // re-acquire on drop (the Uno bridge can reset on open); real data resets the streak
    let lostStreak = 0
    while (keepReadingRef.current) {
      if (!port || !port.readable) {
        console.log('[mon] re-acquiring port, lostStreak =', lostStreak)
        if (lostStreak++ > 8) {
          pushLog(null, '⚠ serial port lost: gave up re-opening it')
          break
        }
        await new Promise((r) => setTimeout(r, 1500)) // wait for re-enumeration
        try {
          port = await openBridgePort()
          portRef.current = port
        } catch (err) {
          pushLog(null, `⚠ serial re-open failed: ${errorText(err)}`)
          port = null
          continue
        }
      }
      if (!port.readable) continue // opened but not readable: the top of the loop re-acquires
      const reader = port.readable.getReader()
      readerRef.current = reader
      try {
        for (;;) {
          const { value, done } = await reader.read()
          if (done) {
            console.log('[mon] read() done — stream closed by device')
            break
          }
          if (!value || value.length === 0) continue
          lostStreak = 0
          rxBytesRef.current += value.length
          if (!sawData) {
            console.log('[mon] first bytes in:', value.length, 'B')
            sawData = true
          }
          const { frames, textLines } = demux.feed(value)
          if (!sawFrame && frames.length) {
            console.log('[mon] first parsed frame:', frames[0].type ?? '?')
            sawFrame = true
          }
          for (const f of frames) handleFrame(f)
          for (const l of textLines) handleLine(l)
        }
      } catch (err) {
        // device lost / transient read error — the outer loop re-acquires
        pushLog(null, `⚠ serial read failed: ${errorText(err)}`)
      } finally {
        try {
          reader.releaseLock()
        } catch {
          // reader already gone with the device
        }
      }
      if (port && !port.readable) port = null // lost -> force re-acquire above
    }
    readerRef.current = null
    keepReadingRef.current = false
    try {
      if (port) await port.close()
    } catch {
      // already closed / device gone
    }
    if (port && portRef.current === port) portRef.current = null
    // drop last-session state so the STATE panel, Voices strip, Live patch
    // panel and drops counter don't show stale values while "disconnected"
    latestStateRef.current = null
    latestVoicesRef.current = null
    patchChRef.current = Array.from({ length: NUM_VOICES }, () => null)
    prevNoteRef.current = null
    prevModeRef.current = null
    prevJackRef.current = null
    prevBtnGateRef.current = null
    prevTrimOpenRef.current = null
    actRef.current = {}
    setConn('idle')
    releaseBridge('monitor')
    pushLog(null, '--- serial disconnected ---')
  }

  const connect = async () => {
    const serial = getSerial()
    if (!serial) return
    if (!claimBridge('monitor')) {
      setConn('error')
      setConnError('the ICSP flasher (System tab) is using the Uno')
      return
    }
    setConnError('')
    setConn('connecting')
    let port: SerialPortLike
    try {
      port = await openBridgePort()
    } catch (err) {
      // NotFoundError = user dismissed the picker: not an error
      releaseBridge('monitor')
      if (err instanceof DOMException && err.name === 'NotFoundError') {
        setConn('idle')
      } else {
        setConn('error')
        setConnError(errorText(err))
        console.error('[mon] connect failed:', err)
      }
      return
    }
    portRef.current = port
    keepReadingRef.current = true
    // seed the bandwidth window at connect so the first reading measures
    // actual traffic, not the idle span since page load; drops are a
    // per-session total, so they restart here too
    bwRef.current = {
      lastBytes: rxBytesRef.current,
      lastFrames: rxFramesRef.current,
      lastT: performance.now(),
      rate: 0,
      frameRate: 0,
    }
    dropsTotalRef.current = 0
    lastDropRtRef.current = null
    setConn('connected')
    console.log(
      `[mon] connected @${BRIDGE_BAUD}; midiOut =`,
      MidiIO.getMidiOutName(),
    )
    pushLog(null, `--- serial connected (${BRIDGE_BAUD} baud) ---`)
    // prod ships OFF: enable on connect so the stream flows (needs a MIDI output)
    if (MidiIO.getMidiOutName() !== null) {
      sendToggleDebug(true)
      setTelemetryEnabled(true)
    } else {
      pushLog(
        null,
        '⚠ no MIDI output selected — telemetry stays OFF (the toggle needs it). Pick one in the Editor tab, then reconnect.',
      )
    }
    readLoop(port)
  }

  const disconnect = async () => {
    // leave the module in its shipped default (silent) before dropping the link
    if (telemetryEnabled && MidiIO.getMidiOutName() !== null)
      sendToggleDebug(false)
    setTelemetryEnabled(false)
    keepReadingRef.current = false
    try {
      await readerRef.current?.cancel()
    } catch {
      // reader already gone
    }
  }

  const toggleTelemetry = () => {
    const next = !telemetryEnabled
    sendToggleDebug(next)
    setTelemetryEnabled(next)
  }

  // flush the event-log queue, refresh live values (~4Hz) and recompute
  // the serial bandwidth over ~1s windows
  useEffect(() => {
    const id = setInterval(() => {
      const now = performance.now()
      const bw = bwRef.current
      if (now - bw.lastT >= 1000) {
        bw.rate =
          ((rxBytesRef.current - bw.lastBytes) * 1000) / (now - bw.lastT)
        bw.frameRate =
          ((rxFramesRef.current - bw.lastFrames) * 1000) / (now - bw.lastT)
        bw.lastBytes = rxBytesRef.current
        bw.lastFrames = rxFramesRef.current
        bw.lastT = now
      }
      setTick((v) => v + 1)
      if (logQueueRef.current.length > 0) {
        const q = logQueueRef.current
        logQueueRef.current = []
        setLog((prev) => [...prev, ...q].slice(-MAX_LOG))
      }
    }, 250)
    return () => clearInterval(id)
  }, [])

  // close the port when the component unmounts
  useEffect(() => {
    return () => {
      keepReadingRef.current = false
      readerRef.current?.cancel().catch(() => {
        // unmounting: a reader that died with the device has nothing left to cancel
      })
    }
  }, [])

  return {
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
  }
}
