/*
 * Pure helpers for the Monitor tab's rest-calibration panel
 * ("Rest calibration"). The panel guides the operator through
 * capturing the module's resting levels (pitch + X/Y/Z + trimmer centers):
 * the module block-averages all inputs (~60ms) and persists the rests to
 * EEPROM when it receives SET_CALIBRATION_STEP with CAPTURE_RESTS_VALUE. Everything here is side-effect free and unit-testable in node:
 * `node scripts/test-calibration.mjs`. The UI in Monitor.tsx only collects
 * telemetry samples and renders the results.
 */

import { CAL_STEP_CAPTURE_RESTS } from '../utils/fwProtocol.gen.ts'

// SET_CALIBRATION_STEP payload for "capture all rests at once"
export const CAPTURE_RESTS_VALUE = CAL_STEP_CAPTURE_RESTS

// pre-check: every watched signal must stay within STABILITY_PP_MAX counts
// peak-to-peak over the last STABILITY_WINDOW_MS before capturing
export const STABILITY_WINDOW_MS = 2000
export const STABILITY_PP_MAX = 2
// enough samples to actually claim stability over the window (state frames
// arrive at ~20Hz, DBG_CV lines slower — 8 covers both without stalling)
export const STABILITY_MIN_SAMPLES = 8

// after sending the capture command: give up waiting for a settled keyframe
export const EFFECT_TIMEOUT_MS = 3000

// one telemetry sample, from either a DBG_CV line or a DBG_STATE frame
export type RestSample = {
  rt: number // arrival time (performance.now() domain)
  pitchRaw: number // pitch ADC raw 0..1023
  // stored calibration.pitch_rest: null = frame without it (older fw), absent = DBG_CV text line
  pitchRest?: number | null
  x: number // mod CV inputs 0..255 (calibrated domain)
  y: number
  z: number
  xConn: boolean // jack detection bits
  yConn: boolean
  zConn: boolean
}

export type PrecheckResult = {
  hasData: boolean // any sample inside the window
  enough: boolean // >= STABILITY_MIN_SAMPLES in the window
  jacksOk: boolean // all three jack bits clear on the latest sample
  pitchStable: boolean
  xStable: boolean
  yStable: boolean
  zStable: boolean
  quiet: boolean // pitch/X/Y/Z all stable — independent of jack detection
  // NEVER gate rest capture on `ready`: an uncalibrated module reports phantom
  // jacks, so jacksOk is false exactly when calibration is needed (it is what
  // fixes the false detection). `ready` is a display aggregate only; the
  // capture gate is host-side (serial + MIDI out), nothing the module reports.
  ready: boolean
  // window peak-to-peak per signal (null without data), for display
  pp: { pitch: number; x: number; y: number; z: number } | null
  latest: RestSample | null
}

const peakToPeak = (vals: number[]): number =>
  Math.max(...vals) - Math.min(...vals)

/*
 * Evaluate the capture pre-conditions over the samples inside the stability
 * window: all jacks disconnected (latest sample) and pitch/X/Y/Z quiet
 * (peak-to-peak <= STABILITY_PP_MAX). Stability is only claimed once the
 * window holds STABILITY_MIN_SAMPLES samples — a lone sample is trivially
 * "stable" but proves nothing.
 */
export const evalPrecheck = (
  samples: RestSample[],
  now: number,
): PrecheckResult => {
  const win = samples.filter((s) => now - s.rt <= STABILITY_WINDOW_MS)
  if (win.length === 0) {
    return {
      hasData: false,
      enough: false,
      jacksOk: false,
      pitchStable: false,
      xStable: false,
      yStable: false,
      zStable: false,
      quiet: false,
      ready: false,
      pp: null,
      latest: null,
    }
  }
  const latest = win[win.length - 1]
  const jacksOk = !latest.xConn && !latest.yConn && !latest.zConn
  const enough = win.length >= STABILITY_MIN_SAMPLES
  const pp = {
    pitch: peakToPeak(win.map((s) => s.pitchRaw)),
    x: peakToPeak(win.map((s) => s.x)),
    y: peakToPeak(win.map((s) => s.y)),
    z: peakToPeak(win.map((s) => s.z)),
  }
  const pitchStable = enough && pp.pitch <= STABILITY_PP_MAX
  const xStable = enough && pp.x <= STABILITY_PP_MAX
  const yStable = enough && pp.y <= STABILITY_PP_MAX
  const zStable = enough && pp.z <= STABILITY_PP_MAX
  const quiet = pitchStable && xStable && yStable && zStable
  return {
    hasData: true,
    enough,
    jacksOk,
    pitchStable,
    xStable,
    yStable,
    zStable,
    quiet,
    ready: jacksOk && quiet,
    pp,
    latest,
  }
}

// pitch_rest is a 64-read average; one raw read dithers a couple of counts around it
export const REST_MATCH_TOL = 3
// pitchRest rides only on keyframes (1/s): wait past the next one
export const REST_SETTLE_MS = 1500
const RAW_WINDOW_MS = 1000

type RestCheck =
  | { kind: 'waiting' }
  | { kind: 'unverifiable'; why: string }
  | { kind: 'match' | 'mismatch'; rest: number; raw: number }

export const rawAtCapture = (
  samples: Pick<RestSample, 'rt' | 'pitchRaw'>[],
  sentAt: number,
): number | null => {
  const v = samples
    .filter((s) => s.rt <= sentAt && s.rt > sentAt - RAW_WINDOW_MS)
    .map((s) => s.pitchRaw)
    .sort((a, b) => a - b)
  return v.length ? v[v.length >> 1] : null
}

export const restCheckText = (c: RestCheck): string => {
  switch (c.kind) {
    case 'waiting':
      return 'waiting for the next keyframe…'
    case 'unverifiable':
      return `not verified: ${c.why}`
    case 'match':
      return `stored pitch rest ${c.rest} matches the input (${c.raw})`
    case 'mismatch':
      return `stored pitch rest ${c.rest} is not the input (${c.raw}): capture again with no cable`
  }
}

export const pitchRestCheck = (
  sentAt: number,
  raw: number | null,
  samples: Pick<RestSample, 'rt' | 'pitchRest'>[],
): RestCheck => {
  if (raw === null)
    return { kind: 'unverifiable', why: 'no pitch reading at capture' }
  const settled = samples.filter((s) => s.rt >= sentAt + REST_SETTLE_MS)
  if (!settled.length) return { kind: 'waiting' }
  const carrying = settled.filter((s) => s.pitchRest !== undefined)
  if (!carrying.length)
    return { kind: 'unverifiable', why: 'text telemetry carries no rest' }
  const rest = carrying[carrying.length - 1].pitchRest
  if (rest === null || rest === undefined)
    return { kind: 'unverifiable', why: 'firmware does not report its rest' }
  return {
    kind: Math.abs(rest - raw) <= REST_MATCH_TOL ? 'match' : 'mismatch',
    rest,
    raw,
  }
}
