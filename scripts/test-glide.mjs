// The previews glide as the module does: same rates, same steps, same voice rule.
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import {
  GlideVoices,
  glideMs,
  glideRate,
  glideStep,
  noteToQ16,
} from '../src/audio/glide.ts'
import { GLIDE_RATE_Q16 } from '../src/utils/glide.gen.ts'
import { displayParam } from '../src/utils/paramDisplay.ts'

// glides the firmware's glide_step made on the host (bootloader/export_editor.py)
const vectors = JSON.parse(
  readFileSync(new URL('fixtures/glide-vector.json', import.meta.url)),
)
assert.equal(vectors.length, 12, 'the fixture carries 12 glides')
let steps = 0
for (const v of vectors) {
  let pos = v.from * 65536
  for (const [dt, want] of v.steps) {
    pos = glideStep(pos, v.to * 65536, glideRate(v.setting), dt)
    assert.equal(pos, want, `setting ${v.setting} ${v.from}->${v.to}`)
    steps++
  }
  assert.equal(pos, v.to * 65536, 'every vector glide lands')
}
console.log(
  `ok - glideStep matches the firmware on ${steps} steps of ${vectors.length} glides`,
)

assert.equal(GLIDE_RATE_Q16.length, 128)
assert.equal(glideRate(0), 0, '0 is off')
for (let p = 1; p < 127; p++)
  assert.ok(glideRate(p + 1) < glideRate(p), `rate falls at ${p}`)
assert.equal(glideMs(48, 60, 0), 0)
assert.ok(Math.abs(glideMs(48, 60, 1) - 8) < 0.01, 'an octave at 1 takes 8 ms')
assert.ok(
  Math.abs(glideMs(48, 55, 85) / glideMs(48, 60, 85) - 7 / 12) < 1e-9,
  'constant rate: a fifth takes 7/12 of an octave',
)
console.log('ok - rates from the firmware: 0 off, falling, constant-rate')

{
  const g = new GlideVoices()
  assert.equal(g.strike(0, 48, 85, 0), 48, 'a fresh voice lands')
  assert.equal(
    g.strike(0, 60, 85, 1000),
    48,
    'the next note starts from the last',
  )
  const half = glideMs(48, 60, 85) / 2
  const mid = g.at(0, 1000 + half)
  assert.ok(Math.abs(mid - 54) < 1e-9, `halfway is the tritone, got ${mid}`)
  assert.equal(
    g.strike(0, 36, 85, 1000 + half),
    mid,
    'a retrigger turns around where it is',
  )
  assert.equal(g.at(0, 1e6), 36, 'and lands')
  assert.deepEqual(g.gliding(), [])
  assert.equal(g.strike(1, 72, 85, 0), 72, 'each voice has its own last pitch')
  assert.equal(g.strike(0, 40, 0, 2e6), 40, 'portamento 0 lands at once')
  assert.deepEqual(g.gliding(), [])
  let prev = 40
  g.strike(0, 52, 99, 0)
  for (let ms = 0; ms <= glideMs(40, 52, 99) + 5; ms += 4) {
    const n = g.at(0, ms)
    assert.ok(n >= prev, `monotonic at ${ms} ms`)
    prev = n
  }
  assert.equal(prev, 52)
}
console.log(
  'ok - voices: fresh lands, next glides from last, retrigger turns, 0 is off',
)

assert.equal(displayParam('portamento', 0), 'off')
assert.equal(displayParam('portamento', 1), '8ms')
assert.equal(displayParam('portamento', 127), '4.1s')
assert.equal(displayParam('portamento', 43), '64ms')
assert.ok(
  Math.abs(noteToQ16(1) - 8 * 65536) < 1e-9,
  'one semitone is 8 cv counts',
)
console.log('ok - the slider shows the time per octave')

{
  // the ▶ phrase on the emulated chip: 0 renders the phrase as before, a glide bends into each note
  const { renderPreview, PREVIEW_STEP_S, YM_SAMPLE_RATE } = await import(
    '../src/audio/opn2Core.ts'
  )
  const opn2 = (
    await WebAssembly.instantiate(readFileSync('src/audio/opn2.wasm'))
  ).instance.exports
  const op = (tl) => ({
    mul: 1,
    tl,
    ar: 31,
    d1: 0,
    sl: 0,
    d2: 0,
    rr: 15,
    am: 0,
    rs: 0,
    det: 0,
  })
  const sine = {
    al: 7,
    fb: 0,
    ams: 0,
    fms: 0,
    operators: [op(0), op(127), op(127), op(127)],
  }
  const plain = renderPreview(opn2, sine)
  assert.deepEqual(
    renderPreview(opn2, sine, undefined, undefined, 0),
    plain,
    'glide 0 is the old phrase',
  )
  // crossings per second over [a, b): the pitch in Hz
  const hz = (s, a, b) => {
    let up = 0
    const i0 = Math.round(a * YM_SAMPLE_RATE)
    const i1 = Math.round(b * YM_SAMPLE_RATE)
    for (let i = i0 + 1; i < i1; i++) if (s[i - 1] < 0 && s[i] >= 0) up++
    return up / (b - a)
  }
  const slow = renderPreview(opn2, sine, undefined, undefined, 113) // 2 s per octave
  const t = PREVIEW_STEP_S // D3 strikes here, from C3
  const early = hz(slow, t + 0.01, t + 0.21)
  const plainEarly = hz(plain, t + 0.01, t + 0.21)
  assert.ok(
    plainEarly > 140 && plainEarly < 155,
    `D3 without glide reads ${plainEarly} Hz`,
  )
  assert.ok(
    early < plainEarly - 5 && early > 125,
    `D3 with glide starts near C3: ${early} Hz`,
  )
  console.log(
    `ok - the phrase glides: D3 opens at ${early.toFixed(1)} Hz, ${plainEarly.toFixed(1)} Hz without`,
  )
}
