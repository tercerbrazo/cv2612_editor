// The Monitor's parser on bytes the firmware's own encoder wrote (cv2612_fw test/probes/telemetry_frames.cpp,
// exported to fixtures/telemetry-frames.json): every frame decodes to what the firmware says it means.
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { EVENT_KINDS, eventText, FrameDemux } from '../src/monitor/frames.ts'
import { EVENT_INSTRUMENT } from '../src/utils/fwProtocol.gen.ts'

const fixture = JSON.parse(
  readFileSync(
    new URL('fixtures/telemetry-frames.json', import.meta.url),
    'utf8',
  ),
)
const bytes = Uint8Array.from(Buffer.from(fixture.stream, 'hex'))
assert.ok(bytes.length > 0, 'the fixture carries a stream')

const expected = (want) => {
  switch (want.type) {
    case 'K':
    case 'D':
      return { type: 'state', frame: want.type, state: want.state }
    case 'V':
      return {
        type: 'voices',
        notes: want.notes,
        gates: want.gates,
        cvs: want.cvs,
      }
    case 'M':
      return { type: 'morph', pos: want.pos }
    case 'E':
      return { type: 'event', kind: want.kind, value: want.value }
    case 'P':
      return { type: 'patch', channel: want.channel, ch: want.ch }
    case 'I': {
      const [, major, minor, variant] = /^(\d+)\.(\d+)(.*)$/.exec(want.stamp)
      return {
        type: 'identity',
        stamp: { version: `v${major}.${minor}`, variant },
      }
    }
  }
  throw new Error(`fixture frame type ${want.type}`)
}

const got = (f) => {
  if (f.type === 'state')
    return { type: f.type, frame: f.frame, state: f.state }
  if (f.type === 'patch') return { type: f.type, channel: f.channel, ch: f.ch }
  return f
}

const check = (chunks, how) => {
  const demux = new FrameDemux()
  const frames = []
  const text = []
  for (const c of chunks) {
    const r = demux.feed(c)
    frames.push(...r.frames)
    text.push(...r.textLines)
  }
  assert.deepEqual(text, [], `${how}: no byte of the stream reads as text`)
  assert.equal(
    frames.length,
    fixture.frames.length,
    `${how}: one parsed frame per frame the firmware wrote`,
  )
  fixture.frames.forEach((want, i) => {
    assert.deepEqual(
      got(frames[i]),
      expected(want),
      `${how}: frame ${i} ('${want.type}')`,
    )
    if (want.type === 'E')
      assert.ok(EVENT_KINDS[want.kind], `event kind ${want.kind} has a name`)
    if (want.type === 'P')
      assert.equal(
        Buffer.from(frames[i].raw).toString('hex'),
        want.raw,
        `${how}: frame ${i} carries channel_t verbatim`,
      )
  })
}

check([bytes], 'whole stream')
check(
  Array.from(bytes, (b) => Uint8Array.of(b)),
  'one byte at a time',
)
// the Monitor's log line for every event the firmware wrote, and for a kind it does not know
const events = fixture.frames.filter((f) => f.type === 'E')
const named = (n) => `#${n}`
assert.deepEqual(
  events.map((e) => eventText(e, named)),
  [
    'event noteOn 70',
    'event noteOff 70',
    'event modeChange → [POLY]',
    'instrument #17 (17) → scene C',
    'scene B restored from EEPROM',
  ],
  'the event log lines of the fixture events',
)
assert.equal(
  eventText(
    events.find((e) => e.kind === EVENT_INSTRUMENT),
    () => null,
  ),
  'instrument 17 → scene C',
  'a dial position with no bank instrument logs as its number',
)
const unknown = Math.max(...Object.keys(EVENT_KINDS).map(Number)) + 1
assert.equal(
  eventText({ kind: unknown, value: 9 }, named),
  `event event#${unknown} 9`,
  'an event kind the editor does not know logs as its number',
)
const types = [...new Set(fixture.frames.map((f) => f.type))].sort().join('')
assert.equal(types, 'DEIKMPV', 'the fixture exercises every frame type')
console.log(
  `ok - ${fixture.frames.length} firmware-encoded frames (${types}) decode to what the firmware meant, whole and byte by byte; ${events.length} events log as text`,
)
