// The MIDI In preview and the manual's voice lab hand out voices as the firmware does, step for step:
// scripts/fixtures/voice-alloc-traces.json is the firmware playing each script (cv2612_fw keeps it fresh).
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { makeVoiceEngine } from '../public/manual-doc/voice-engine.js'
import { makePolyVoices } from '../src/audio/voiceAlloc.js'
import { MAX_VOICES as VOICES } from '../src/utils/playModes.gen.ts'

const { traces } = JSON.parse(
  readFileSync(
    new URL('fixtures/voice-alloc-traces.json', import.meta.url),
    'utf8',
  ),
)
// the lab runs on the manual's own firmware tables, as modes-lab.js does
const { voices: tables } = JSON.parse(
  readFileSync(
    new URL('../public/manual-doc.html', import.meta.url),
    'utf8',
  ).match(
    /<script id="fw-data" type="application\/json">([\s\S]*?)<\/script>/,
  )[1],
)
assert.ok(tables, "manual-doc.html's fw-data has no voice tables")
const modes = new Set(traces.map((t) => t.mode))
assert.deepEqual(
  [...modes].sort(),
  ['CHORD', 'DUO', 'MONO', 'POLY', 'TRIO'],
  'the traces cover every mode the lab allocates deterministically',
)

// ops as tools/manual_modes.cpp reads them; at each snap, [keyed mask, note of each keyed voice]
function replay(ops, player) {
  const out = []
  const t = ops.trim().split(/\s+/)
  for (let i = 0; i < t.length; i++) {
    if (t[i] === 'snap') {
      out.push(player.snap())
      continue
    }
    const a = Number(t[++i])
    if (t[i - 1] === 'on') player.on(a)
    else if (t[i - 1] === 'off') player.off(a)
    else if (t[i - 1] === 'pedal') player.pedal(a >= 64)
    else throw new Error(`unknown op ${t[i - 1]}`)
  }
  return out
}
const snapOf = (sounding) => {
  let keyed = 0
  const notes = []
  for (let i = 0; i < VOICES; i++) {
    const n = sounding(i)
    if (n < 0) continue
    keyed |= 1 << i
    notes.push([i, n])
  }
  return { keyed, notes }
}
const firmware = (s) => ({
  keyed: s.keyed,
  notes: s.note.flatMap((n, i) => ((s.keyed >> i) & 1 ? [[i, n]] : [])),
})

// the preview: the allocator alone, as src/audio/live.ts drives it
const preview = () => {
  const p = makePolyVoices(VOICES)
  return {
    on: (n) => p.noteOn(n),
    off: (n) => p.noteOff(n),
    pedal: (d) => p.pedal(d),
    snap: () => snapOf(p.sounding),
  }
}
const lab = (mode) => {
  const e = makeVoiceEngine(tables)
  e.setMode(mode)
  return {
    on: (n) => e.noteOn(n),
    off: (n) => e.noteOff(n),
    pedal: (d) => e.pedal(d),
    snap: () => {
      const v = e.voices()
      return snapOf((i) => (v[i].on ? v[i].note : -1))
    },
  }
}

let compared = 0
for (const t of traces) {
  const want = t.snaps.map(firmware)
  const snaps = t.ops.split(/\s+/).filter((o) => o === 'snap').length
  assert.equal(want.length, snaps, `${t.name}: fixture snaps vs the script's`)
  const players = [['voice lab', lab(t.mode)]]
  if (t.mode === 'POLY') players.push(['MIDI In preview', preview()])
  for (const [who, p] of players) {
    const got = replay(t.ops, p)
    assert.equal(got.length, want.length, `${who}, ${t.name}: snaps taken`)
    for (let i = 0; i < want.length; i++)
      assert.deepEqual(
        got[i],
        want[i],
        `${who}, ${t.name}, snap ${i}: ${t.ops}`,
      )
    compared += got.length
  }
}
console.log(
  `voice-alloc: ${compared} snapshots of ${traces.length} firmware traces match (lab: all, preview: POLY)`,
)
