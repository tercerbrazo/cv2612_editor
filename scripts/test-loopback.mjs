/*
 * Tests for the interface loopback self-test (src/utils/midiLoopback.ts).
 */
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { BOOT_SYX_MFR_BYTES } from '../src/utils/bootProtocol.gen.ts'
import {
  ENTER_WAIT_MS,
  enterBootloaderMsg,
  frameDelayMs,
  hexToFrames,
} from '../src/utils/midiFlasher.ts'
import {
  compareLoopback,
  ECHO_WAIT_MS,
  guessInput,
  loopbackProbes,
  loopbackText,
  PROBE_FRAMES,
  PROBE_MFR,
  PROBE_NOTE,
  probeOf,
  runLoopback,
} from '../src/utils/midiLoopback.ts'

let n = 0
const ok = (name, fn) => {
  fn()
  n++
  console.log(`ok - ${name}`)
}
const okAsync = async (name, fn) => {
  await fn()
  n++
  console.log(`ok - ${name}`)
}

const manifest = JSON.parse(
  readFileSync('public/firmware/manifest.json', 'utf8'),
)
const fwFile = manifest.firmwares[0]?.file
assert.ok(fwFile, 'the catalog lists no firmware to probe with')
const frames = hexToFrames(readFileSync(`public/firmware/${fwFile}`, 'utf8'))
assert.ok(
  frames.length > PROBE_FRAMES,
  `${fwFile}: only ${frames.length} frames`,
)
const probes = loopbackProbes(frames)

ok('probes keep the length of the real messages', () => {
  assert.equal(probes.length, 1 + PROBE_FRAMES)
  assert.equal(probes[0].length, enterBootloaderMsg().length)
  probes
    .slice(1)
    .forEach((p, i) => assert.equal(p.length, frames[i].length, `frame ${i}`))
})

ok(
  'probes carry no CV2612 manufacturer id, so neither app nor bootloader reacts',
  () => {
    for (const p of probes) {
      assert.equal(p[0], 0xf0)
      assert.equal(p[p.length - 1], 0xf7)
      assert.deepEqual(p.slice(1, 1 + PROBE_MFR.length), PROBE_MFR)
      assert.notDeepEqual(p.slice(1, 1 + BOOT_SYX_MFR_BYTES.length), [
        ...BOOT_SYX_MFR_BYTES,
      ])
      assert.ok(
        p.slice(1, -1).every((b) => b < 0x80),
        'a data byte has its top bit set',
      )
    }
  },
)

ok('probes are pairwise distinct within their first 10 bytes', () => {
  const heads = new Set(probes.slice(1).map((p) => p.slice(0, 10).join()))
  assert.equal(heads.size, PROBE_FRAMES)
})

const verdict = (got, note = true) => compareLoopback(probes, got, note)

ok('a clean echo is ok', () => {
  const r = verdict(probes.map((p) => [...p]))
  assert.equal(r.verdict, 'ok')
  assert.equal(r.intact, probes.length)
  assert.match(loopbackText(r), /Interface OK/)
})

ok('nothing back, not even the note: no link', () => {
  assert.equal(verdict([], false).verdict, 'no-link')
})

ok('the note back but no SysEx: SysEx blocked', () => {
  const r = verdict([], true)
  assert.equal(r.verdict, 'sysex-blocked')
  assert.match(loopbackText(r), /blocks SysEx/)
})

ok('SysEx cut at 128 B: truncated, with the cut length', () => {
  const r = verdict(
    probes.map((p) => (p.length > 128 ? [...p.slice(0, 127), 0xf7] : [...p])),
  )
  assert.equal(r.verdict, 'truncated')
  assert.equal(r.cutAt, 128)
  assert.equal(r.truncated, PROBE_FRAMES)
  assert.match(loopbackText(r), /cut at 128 B/)
})

ok('one flipped byte in one frame: corrupt, the rest intact', () => {
  const got = probes.map((p) => [...p])
  got[5][40] ^= 0x01
  const r = verdict(got)
  assert.equal(r.verdict, 'corrupt')
  assert.deepEqual([r.intact, r.altered, r.missing], [probes.length - 1, 1, 0])
})

ok('one frame lost: counted missing without misaligning the rest', () => {
  const got = probes.filter((_, i) => i !== 7).map((p) => [...p])
  const r = verdict(got)
  assert.equal(r.verdict, 'corrupt')
  assert.deepEqual([r.intact, r.missing], [probes.length - 1, 1])
})

ok('non-SysEx traffic in the echo is ignored', () => {
  const got = [[0xf8], ...probes.map((p) => [...p]), [0xfe], [0x90, 60, 100]]
  assert.equal(verdict(got).verdict, 'ok')
})

ok('the input named like the output is picked first', () => {
  const ins = [
    { id: 'a', name: 'Other' },
    { id: 'b', name: 'USB MIDI' },
  ]
  assert.equal(guessInput(ins, 'USB MIDI').id, 'b')
  assert.equal(guessInput(ins, 'Nope').id, 'a')
  assert.equal(guessInput([], 'USB MIDI'), undefined)
})

await okAsync(
  'runLoopback paces like a real update and restores the input handler',
  async () => {
    const inp = { onmidimessage: null }
    const before = () => {}
    inp.onmidimessage = before
    const out = { send: (d) => inp.onmidimessage({ data: Uint8Array.from(d) }) }
    const sleeps = []
    const r = await runLoopback(
      out,
      inp,
      probes,
      () => {},
      async (ms) => void sleeps.push(ms),
    )
    assert.equal(r.verdict, 'ok')
    assert.equal(r.noteBack, true)
    assert.deepEqual(sleeps, [
      ENTER_WAIT_MS,
      ...probes.slice(1).map(frameDelayMs),
      ECHO_WAIT_MS,
    ])
    assert.equal(
      inp.onmidimessage,
      before,
      'the previous input handler was not restored',
    )
  },
)

await okAsync(
  'runLoopback through an interface that drops SysEx reports it blocked',
  async () => {
    const inp = { onmidimessage: null }
    const out = {
      send: (d) =>
        d[0] !== 0xf0 && inp.onmidimessage({ data: Uint8Array.from(d) }),
    }
    const r = await runLoopback(
      out,
      inp,
      probes,
      () => {},
      async () => {},
    )
    assert.equal(r.verdict, 'sysex-blocked')
    assert.deepEqual(PROBE_NOTE, [0x8d, 0x00, 0x00])
  },
)

console.log(`\n${n} loopback checks passed`)
