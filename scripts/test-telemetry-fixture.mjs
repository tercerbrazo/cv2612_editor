// The Monitor's parser on bytes the firmware's own encoder wrote (cv2612_fw test/probes/telemetry_frames.cpp,
// exported to fixtures/telemetry-frames.json): every frame decodes to what the firmware says it means.
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { EVENT_KINDS, FrameDemux } from '../src/monitor/frames.ts'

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
    case 'E':
      return { type: 'event', kind: want.kind, value: want.value }
    case 'P':
      return { type: 'patch', channel: want.channel, ch: want.ch }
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
const types = [...new Set(fixture.frames.map((f) => f.type))].sort().join('')
assert.equal(types, 'DEKPV', 'the fixture exercises every frame type')
console.log(
  `ok - ${fixture.frames.length} firmware-encoded frames (${types}) decode to what the firmware meant, whole and byte by byte`,
)
