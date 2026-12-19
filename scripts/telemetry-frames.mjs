// DBG_STATE frames synthesized from the protocol spec, for the parser tests and the Monitor's browser test.
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import {
  TELEMETRY_FRAMING,
  TELEMETRY_SYNC,
} from '../src/utils/fwProtocol.gen.ts'
export const frame = (type, payload, { badXor = false, ver = 1 } = {}) => {
  const t = typeof type === 'string' ? type.charCodeAt(0) : type
  let xor = t ^ payload.length
  for (const b of payload) xor ^= b
  if (badXor) xor ^= 0xff
  return Uint8Array.from([0xaa, ver, t, payload.length, ...payload, xor])
}

export const u16 = (v) => [v & 0xff, (v >> 8) & 0xff]
export const i16 = (v) => u16(v & 0xffff)
export const i8 = (v) => [v & 0xff]

export const KEY_DEFAULTS = {
  pitchRaw: 512,
  cv: 640,
  bend: -100,
  k: 41,
  ax: -7,
  ay: 0,
  az: -18,
  x: 135,
  y: 134,
  z: 3,
  jackFlags: 0b001, // X connected
  modW: -128,
  modX: 0,
  modY: 12,
  modZ: -18,
  note: 45,
  modeQuant: 0 | (1 << 3), // MONO + quantize chromatic
  tu: 64,
  tr: 63,
  tl0: 28,
  tl3: 15,
  loopRate: 1127,
  dropCount: 2,
}

// legacy (len 27) keyframe payload; pass pitchRest for a v2 (len 29) one
export const keyPayload = (over = {}) => {
  const v = { ...KEY_DEFAULTS, ...over }
  return Uint8Array.from([
    ...u16(v.pitchRaw),
    ...u16(v.cv),
    ...i16(v.bend),
    ...i8(v.k),
    ...i8(v.ax),
    ...i8(v.ay),
    ...i8(v.az),
    v.x,
    v.y,
    v.z,
    v.jackFlags,
    ...i8(v.modW),
    ...i8(v.modX),
    ...i8(v.modY),
    ...i8(v.modZ),
    v.note,
    v.modeQuant,
    v.tu,
    v.tr,
    v.tl0,
    v.tl3,
    ...u16(v.loopRate),
    v.dropCount,
    ...(v.pitchRest !== undefined ? u16(v.pitchRest) : []), // v2
    ...(v.ledBright !== undefined ? [v.ledBright, v.bindMask] : []), // v3
    ...(v.rawX !== undefined
      ? [...u16(v.rawX), ...u16(v.rawY), ...u16(v.rawZ)]
      : []), // v4
    ...(v.stackFree !== undefined ? u16(v.stackFree) : []), // v5
    ...(v.fwMajor !== undefined ? [v.fwMajor, v.fwMinor] : []), // v6
  ])
}

export const ascii = (s) => Uint8Array.from([...s].map((c) => c.charCodeAt(0)))
export const concat = (...parts) => {
  const total = parts.reduce((n, p) => n + p.length, 0)
  const out = new Uint8Array(total)
  let o = 0
  for (const p of parts) {
    out.set(p, o)
    o += p.length
  }
  return out
}

// the firmware's own encoded stream (fixtures/telemetry-frames.json), cut into one byte array per frame
export const firmwareFrames = () => {
  const fixture = JSON.parse(
    readFileSync(
      new URL('fixtures/telemetry-frames.json', import.meta.url),
      'utf8',
    ),
  )
  const bytes = Uint8Array.from(Buffer.from(fixture.stream, 'hex'))
  const out = []
  for (let i = 0; i < bytes.length; ) {
    assert.equal(bytes[i], TELEMETRY_SYNC, `fixture stream: no sync at ${i}`)
    const end = i + TELEMETRY_FRAMING + bytes[i + 3]
    out.push({ want: fixture.frames[out.length], bytes: bytes.slice(i, end) })
    i = end
  }
  assert.equal(
    out.length,
    fixture.frames.length,
    'the stream cuts into one frame per frame the fixture lists',
  )
  for (const { want, bytes } of out)
    assert.equal(String.fromCharCode(bytes[2]), want.type, 'frame type byte')
  return out
}
