/*
 * The DAW recall clip (src/utils/recallClip.ts), read back by a reader written from the SMF spec
 * (MIDI 1.0 Standard MIDI Files, RP-001), not from the encoder: a valid type-0 file whose
 * events are exactly the live stream, spaced so the DIN wire is never full, and nothing else.
 */
import assert from 'node:assert/strict'
import { CHANNEL_PARAMS, MidiCommands, OPERATOR_PARAMS } from '../src/enums.ts'
import {
  CHANNEL_IDS,
  OPERATOR_IDS,
  ROUTING_BOTH,
  SCENE_IDS,
} from '../src/utils/moduleIds.ts'
import { getParamMeta, getParamMidiCc } from '../src/utils/paramsHelpers.ts'
import {
  downloadRecallClip,
  encodeRecallClip,
  instrumentRecallMessages,
  patchRecallMessages,
  RECALL_BAR_TICKS,
  RECALL_PPQ,
  RECALL_TEMPO_US,
  RECALL_TICKS_PER_MESSAGE,
  recallFileName,
  vlq,
} from '../src/utils/recallClip.ts'
import { COMMANDS_CHANNEL, SETTINGS_CHANNEL } from '../src/utils/settingsCC.ts'
import { patchMessages } from '../src/utils/syncMessages.ts'
import { FACTORY_SOUNDS } from './factory-bank.mjs'
import { state } from './vector-states.mjs'

let passed = 0
const ok = (name) => {
  passed++
  console.log(`ok - ${name}`)
}

// DIN MIDI: 31250 baud, 10 bits a byte
const WIRE_BYTES_PER_S = 3125

const readSmf = (bytes) => {
  let at = 0
  const take = (n) => {
    if (at + n > bytes.length)
      throw new Error(`truncated at ${at} (+${n} of ${bytes.length})`)
    const out = bytes.subarray(at, at + n)
    at += n
    return out
  }
  const be = (n) => take(n).reduce((v, b) => v * 256 + b, 0)
  const tag = () => String.fromCharCode(...take(4))
  const varLen = () => {
    let v = 0
    for (let i = 0; i < 4; i++) {
      const b = take(1)[0]
      v = v * 128 + (b & 0x7f)
      if (!(b & 0x80)) return v
    }
    throw new Error('variable-length quantity longer than 4 bytes')
  }
  assert.equal(tag(), 'MThd')
  assert.equal(be(4), 6, 'header chunk length')
  const format = be(2)
  const ntrks = be(2)
  const division = be(2)
  assert.equal(division & 0x8000, 0, 'ticks per quarter note, not SMPTE')
  const tracks = []
  for (let t = 0; t < ntrks; t++) {
    assert.equal(tag(), 'MTrk')
    const len = be(4)
    const end = at + len
    assert.ok(
      end <= bytes.length,
      `track ${t} declares ${len} bytes past the file`,
    )
    const events = []
    let tick = 0
    let running = 0
    while (at < end) {
      tick += varLen()
      let status = bytes[at]
      if (status & 0x80) at++
      else if (running) status = running
      else throw new Error(`data byte ${status} with no running status`)
      if (status === 0xff) {
        const type = take(1)[0]
        events.push({ tick, meta: type, data: [...take(varLen())] })
      } else if (status === 0xf0 || status === 0xf7) {
        events.push({ tick, sysex: [...take(varLen())] })
      } else {
        running = status
        const n = (status & 0xf0) === 0xc0 || (status & 0xf0) === 0xd0 ? 1 : 2
        events.push({ tick, midi: [status, ...take(n)] })
      }
    }
    assert.equal(at, end, `track ${t} events end on its declared length`)
    tracks.push(events)
  }
  assert.equal(at, bytes.length, 'nothing after the last track')
  return { format, division, tracks }
}

const check = (what, bytes, messages, name) => {
  const smf = readSmf(bytes)
  assert.equal(smf.format, 0, `${what}: format 0`)
  assert.equal(smf.tracks.length, 1, `${what}: one track`)
  assert.equal(smf.division, RECALL_PPQ)
  const [track] = smf.tracks
  const metas = track.filter((e) => e.meta !== undefined)
  const name03 = metas.find((e) => e.meta === 0x03)
  assert.equal(
    new TextDecoder().decode(Uint8Array.from(name03.data)),
    name,
    `${what}: the track is named after the sound`,
  )
  const tempo = metas.find((e) => e.meta === 0x51)
  assert.equal(tempo.tick, 0)
  const us = tempo.data.reduce((v, b) => v * 256 + b, 0)
  assert.equal(us, RECALL_TEMPO_US)
  const eot = track.at(-1)
  assert.equal(eot.meta, 0x2f, `${what}: ends with End of Track`)
  assert.equal(metas.filter((e) => e.meta === 0x2f).length, 1)
  assert.equal(eot.tick % RECALL_BAR_TICKS, 0, `${what}: ends on a bar line`)
  assert.ok(
    eot.tick - track.at(-2).tick <= RECALL_BAR_TICKS,
    `${what}: no more than a bar after the last CC`,
  )
  assert.equal(track.filter((e) => e.sysex).length, 0, `${what}: no SysEx`)

  const midi = track.filter((e) => e.midi)
  assert.deepEqual(
    midi.map((e) => [e.midi[0] & 0x0f, e.midi[1], e.midi[2]]),
    messages,
    `${what}: the CCs are the live stream, in order`,
  )
  for (const e of midi) {
    assert.equal(e.midi[0] & 0xf0, 0xb0, `${what}: only control changes`)
    const ch = e.midi[0] & 0x0f
    assert.ok(
      ch !== SETTINGS_CHANNEL && ch !== COMMANDS_CHANNEL,
      `${what}: nothing on the settings or command channels (no SAVE_STATE, no CRC)`,
    )
  }
  assert.equal(midi[0].tick, 0, `${what}: the first CC on the first tick`)
  // ms per tick at the clip's tempo; one CC takes 3 bytes of wire
  const msPerTick = RECALL_TEMPO_US / 1000 / RECALL_PPQ
  const wireMs = (3 * 1000) / WIRE_BYTES_PER_S
  for (let i = 1; i < midi.length; i++) {
    const gap = midi[i].tick - midi[i - 1].tick
    assert.equal(gap, RECALL_TICKS_PER_MESSAGE, `${what}: CC ${i} spacing`)
    assert.ok(
      gap * msPerTick >= 2 * wireMs,
      `${what}: at the clip's tempo a CC leaves the wire idle at least as long as it took (${(gap * msPerTick).toFixed(2)} ms vs ${wireMs} ms)`,
    )
  }
  return { ms: (eot.tick * RECALL_TEMPO_US) / 1000 / RECALL_PPQ, midi }
}

// the patch: exactly the full live stream, every cell and both scene halves
{
  const patch = state(true).patches[0]
  const msgs = patchMessages(patch)
  assert.deepEqual(
    patchRecallMessages(patch),
    msgs,
    'the export is the live stream',
  )
  const bytes = encodeRecallClip(msgs, 'rich')
  const { ms } = check('patch', bytes, msgs, 'rich')
  console.log(
    `  patch clip: ${msgs.length} CCs, ${bytes.length} bytes, ${ms} ms at 120 bpm`,
  )
  ok('patch clip: valid SMF type 0, the live stream, spaced, ends on a bar')
}

// the live path sends only what changed; the clip is that path from nothing
{
  const rich = state(true).patches[0]
  const plain = state(false).patches[0]
  const diff = patchMessages(rich, plain)
  const full = patchMessages(rich)
  assert.ok(diff.length > 0 && diff.length < full.length)
  const key = ([ch, cc]) => `${ch}:${cc}`
  const fullByKey = new Map(full.map((m) => [key(m), m]))
  for (const m of diff)
    assert.deepEqual(fullByKey.get(key(m)), m, 'a diff CC is the full CC')
  assert.deepEqual(patchMessages(rich, rich), [], 'no change, nothing sent')
  ok(
    'the live patch switch is the same builder, filtered by the patch it leaves',
  )
}

// every factory instrument: decoded back to its sound in all 24 cells, both outputs on
{
  const lrCc = (cid) => getParamMidiCc('lr', 0, cid, 0)
  for (const { name, ...inst } of FACTORY_SOUNDS) {
    const msgs = instrumentRecallMessages(inst)
    check(name, encodeRecallClip(msgs, name), msgs, name)
    const byKey = new Map(msgs.map(([ch, cc, v]) => [`${ch}:${cc}`, v]))
    assert.equal(byKey.size, msgs.length, `${name}: no CC sent twice`)
    const value = (id, sid, cid, op) => {
      const { ch, cc } = getParamMidiCc(id, sid, cid, op)
      const v = byKey.get(`${ch}:${cc}`)
      assert.notEqual(
        v,
        undefined,
        `${name}: ${id} of ${sid}/${cid}/${op} sent`,
      )
      return v >> (7 - getParamMeta(id).bits)
    }
    for (const cid of CHANNEL_IDS) {
      const { ch, cc } = lrCc(cid)
      assert.equal(
        byKey.get(`${ch}:${cc}`) >> (7 - getParamMeta('lr').bits),
        ROUTING_BOTH,
        `${name}: voice ${cid} on both outputs`,
      )
      for (const sid of SCENE_IDS) {
        for (const id of CHANNEL_PARAMS)
          assert.equal(value(id, sid, cid, 0), inst[id], `${name} ${id}`)
        for (const op of OPERATOR_IDS)
          for (const [id, v] of Object.entries(inst.operators[op]))
            assert.equal(value(id, sid, cid, op), v, `${name} op${op} ${id}`)
      }
    }
    assert.equal(
      msgs.length,
      CHANNEL_IDS.length *
        (1 +
          SCENE_IDS.length *
            (CHANNEL_PARAMS.length +
              OPERATOR_IDS.length * OPERATOR_PARAMS.length)),
      `${name}: routing + 24 cells`,
    )
  }
  ok(
    `${FACTORY_SOUNDS.length} factory instruments: every cell of every scene decodes to the sound`,
  )
}

// a CC the firmware reads as a command would be the one thing a clip must never carry
{
  const all = [
    ...patchMessages(state(true).patches[0]),
    ...instrumentRecallMessages(FACTORY_SOUNDS[0]),
  ]
  assert.ok(
    !all.some(
      ([ch, cc]) => ch === COMMANDS_CHANNEL && cc === MidiCommands.SAVE_STATE,
    ),
  )
  assert.equal(recallFileName('a/b', 'patch'), 'a-b (DAW recall).mid')
  assert.equal(recallFileName('', 'patch'), 'patch (DAW recall).mid')
  ok('no SAVE_STATE; a file-safe name')
}

// a reader that disagrees with a broken file: the checks above are not vacuous
{
  const good = encodeRecallClip(patchMessages(state(true).patches[0]), 'x')
  const short = good.slice(0, -1)
  assert.throws(() => readSmf(short))
  const lying = Uint8Array.from(good)
  lying[21] ^= 1 // the track length's low byte
  assert.throws(() => readSmf(lying))
  ok('the reader rejects a truncated file and a wrong track length')
}

// variable-length quantities: the SMF spec's own table (RP-001), and nothing past its 4 bytes
{
  const table = [
    [0, [0x00]],
    [0x40, [0x40]],
    [0x7f, [0x7f]],
    [0x80, [0x81, 0x00]],
    [0x2000, [0xc0, 0x00]],
    [0x3fff, [0xff, 0x7f]],
    [0x4000, [0x81, 0x80, 0x00]],
    [0x100000, [0xc0, 0x80, 0x00]],
    [0x1fffff, [0xff, 0xff, 0x7f]],
    [0x200000, [0x81, 0x80, 0x80, 0x00]],
    [0x8000000, [0xc0, 0x80, 0x80, 0x00]],
    [0xfffffff, [0xff, 0xff, 0xff, 0x7f]],
  ]
  for (const [n, bytes] of table) assert.deepEqual(vlq(n), bytes, `vlq(${n})`)
  for (const bad of [0x10000000, -1, 1.5, Number.NaN])
    assert.throws(() => vlq(bad), /out of range/, `vlq(${bad}) refuses`)
  ok('delta times encode as the SMF table and refuse what 4 bytes cannot hold')
}

// a clip with no CCs is still a file a DAW opens: one empty bar
{
  const smf = readSmf(encodeRecallClip([], 'empty'))
  const [track] = smf.tracks
  assert.equal(track.filter((e) => e.midi).length, 0, 'no CCs')
  assert.deepEqual(
    track.map((e) => [e.tick, e.meta]),
    [
      [0, 0x03],
      [0, 0x51],
      [0, 0x58],
      [RECALL_BAR_TICKS, 0x2f],
    ],
    'name, tempo, time signature, then End of Track on the first bar line',
  )
  ok('an empty clip is one empty bar')
}

// the download: the browser gets exactly the encoded clip, as audio/midi, under the clip's name
{
  const msgs = instrumentRecallMessages(FACTORY_SOUNDS[0])
  const seen = []
  const { createObjectURL, revokeObjectURL } = URL
  const hadDocument = 'document' in globalThis
  URL.createObjectURL = (blob) => {
    seen.push(['url', blob])
    return 'blob:clip'
  }
  URL.revokeObjectURL = (url) => seen.push(['revoke', url])
  globalThis.document = {
    createElement: (tag) => {
      const a = { tag, click: () => seen.push(['click', a.href, a.download]) }
      return a
    },
  }
  try {
    downloadRecallClip(msgs, 'a/b', 'instrument')
  } finally {
    URL.createObjectURL = createObjectURL
    URL.revokeObjectURL = revokeObjectURL
    if (!hadDocument) delete globalThis.document
  }
  assert.deepEqual(
    seen.map(([k, ...v]) => (k === 'url' ? [k, v[0].type] : [k, ...v])),
    [
      ['url', 'audio/midi'],
      ['click', 'blob:clip', 'a-b (DAW recall).mid'],
      ['revoke', 'blob:clip'],
    ],
    'one audio/midi blob, clicked under the file-safe name, then released',
  )
  assert.deepEqual(
    new Uint8Array(await seen[0][1].arrayBuffer()),
    encodeRecallClip(msgs, 'a/b'),
    'the blob is the encoded clip, the track named as typed',
  )
  ok('the download hands over the encoded clip under its recall name')
}

console.log(`\n${passed} passed`)
