// Scene and patch presets: src/scenePresets.json names only factory instruments, six per scene,
// four scenes per patch; a broken reference fails here, never plays Init. Plus SEQ "one voice per step".
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { toBrowserView } from '../src/utils/categories.ts'
import { ONE_VOICE_PER_STEP } from '../src/utils/defaultSettings.ts'
import {
  factoryId,
  factoryLibrary,
  INIT_INSTRUMENT_ID,
} from '../src/utils/persist.ts'
import {
  presetChannels,
  presetPatch,
  presetProblems,
} from '../src/utils/scenePresets.ts'
import { FACTORY_JSON } from './factory-bank.mjs'

let checks = 0
const ok = (label) => {
  checks++
  console.log(`ok - ${label}`)
}

const RAW = readFileSync(
  new URL('../src/scenePresets.json', import.meta.url),
  'utf8',
)
const FILE = JSON.parse(RAW)
const LIBRARY = factoryLibrary(FACTORY_JSON)
const copy = () => JSON.parse(RAW)

{
  assert.deepEqual(presetProblems(FILE, LIBRARY), [])
  // counted a second way, from the text: a preset the parse dropped (a repeated key) would differ
  const named = [...RAW.matchAll(/"name":\s*"([^"]+)"/g)].map((m) => m[1])
  const voices = [...RAW.matchAll(/"voices":\s*\[([^\]]*)\]/g)]
  assert.equal(
    named.length,
    FILE.scenes.length + FILE.patches.length,
    'every "name" in the text is a preset the parse kept',
  )
  assert.equal(voices.length, FILE.scenes.length)
  assert.ok(FILE.scenes.length >= 2 && FILE.patches.length >= 1)
  const referenced = new Set(FILE.scenes.flatMap((s) => s.voices))
  ok(
    `${FILE.scenes.length} scene presets and ${FILE.patches.length} patch presets, ${referenced.size} distinct factory instruments, none missing`,
  )
}

{
  const cases = [
    [
      (f) => {
        f.scenes[0].voices[2] = 'Heavier Kik'
      },
      /names "Heavier Kik", not a factory instrument/,
    ],
    [
      (f) => {
        f.scenes[0].voices.pop()
      },
      /has 5 voices, not 6/,
    ],
    [
      (f) => {
        f.scenes[1].voices.push(f.scenes[1].voices[0])
      },
      /has 7 voices, not 6/,
    ],
    [
      (f) => {
        f.scenes.at(-1).name = f.scenes[0].name // Ensemble: no patch preset names it
      },
      /scene preset ".*" is named twice/,
    ],
    [
      (f) => {
        f.patches.push({ ...f.patches[0] })
      },
      /patch preset ".*" is named twice/,
    ],
    [
      (f) => {
        f.patches[0].scenes[3] = 'Nope Kit'
      },
      /names "Nope Kit", not a scene preset/,
    ],
    [
      (f) => {
        f.patches[0].scenes.pop()
      },
      /has 3 scenes, not 4/,
    ],
  ]
  for (const [mutate, want] of cases) {
    const f = copy()
    mutate(f)
    const problems = presetProblems(f, LIBRARY)
    assert.equal(problems.length, 1, `one problem, got ${problems.join(' | ')}`)
    assert.match(problems[0], want)
  }
  // a user instrument that happens to carry a factory id is not a factory instrument
  const lib = structuredClone(LIBRARY)
  const kick = factoryId('Heavier Kick')
  lib[kick] = { ...lib[kick], system: false }
  assert.ok(
    presetProblems(FILE, lib).some((p) =>
      /"Heavier Kick", not a factory/.test(p),
    ),
  )
  ok(`the validator names each of ${cases.length + 1} broken files`)
}

{
  for (const s of FILE.scenes) {
    const channels = presetChannels(FILE, s.name, LIBRARY)
    assert.equal(channels.length, 6)
    channels.forEach((ch, v) => {
      const want = factoryId(s.voices[v])
      assert.equal(ch.origin, want, `${s.name} voice ${v + 1}`)
      assert.notEqual(ch.origin, INIT_INSTRUMENT_ID)
      const { origin, ...sound } = ch
      assert.deepEqual(sound, LIBRARY[want].instrument)
    })
    const op = LIBRARY[factoryId(s.voices[0])].instrument.operators[0]
    const was = op.tl
    channels[0].operators[0].tl = was ^ 1
    assert.equal(
      op.tl,
      was,
      'the cells are copies: editing one leaves the library alone',
    )
  }
  const missing = structuredClone(LIBRARY)
  delete missing[factoryId(FILE.scenes[0].voices[0])]
  assert.throws(
    () => presetChannels(FILE, FILE.scenes[0].name, missing),
    /is not in the library/,
    'a missing instrument throws instead of becoming Init',
  )
  assert.throws(() => presetChannels(FILE, 'Nope', LIBRARY), /no scene preset/)
  for (const p of FILE.patches) {
    const patch = presetPatch(FILE, p.name, LIBRARY, 'pid1', 'My band')
    assert.equal(patch.id, 'pid1')
    assert.equal(patch.name, 'My band')
    assert.deepEqual(patch.routing, [3, 3, 3, 3, 3, 3])
    assert.equal(patch.scenes.length, 4)
    patch.scenes.forEach((scene, sid) => {
      assert.equal(scene.lfo, 0)
      assert.deepEqual(
        scene.channels.map((c) => c.origin),
        FILE.scenes.find((s) => s.name === p.scenes[sid]).voices.map(factoryId),
        `${p.name} scene ${'ABCD'[sid]}`,
      )
    })
  }
  ok(
    'every preset resolves to copies of its factory instruments; a missing one throws',
  )
}

{
  const { sequence, stp } = ONE_VOICE_PER_STEP
  // settings_t.sequence[6]: bit s of voice v = step s (cv2612_fw module_midi.cpp SET_SEQ_STEP_ON)
  const words = sequence.map((row) =>
    row.reduce((w, on, s) => w | (on ? 1 << s : 0), 0),
  )
  assert.deepEqual(words, [0x01, 0x02, 0x04, 0x08, 0x10, 0x20])
  // sequence_steps is the last step index: 5 plays steps 0..5
  assert.equal(stp, 5)
  for (let s = 0; s <= stp; s++)
    assert.equal(
      sequence.filter((row) => row[s]).length,
      1,
      `step ${s + 1} plays one voice`,
    )
  assert.ok(sequence.every((row) => row.length === 16))
  ok('SEQ one voice per step: words 0x01..0x20, sequence_steps 5 = 6 steps')
}

{
  const kits = { browserType: 'kits', browserCategory: 'ALL' }
  assert.deepEqual(toBrowserView('library', 'SCENES'), kits)
  assert.deepEqual(toBrowserView('patch', 'SCENES'), kits)
  assert.deepEqual(toBrowserView('kits', 'BASS'), {
    browserType: 'kits',
    browserCategory: 'BASS',
  })
  assert.deepEqual(toBrowserView('library', 'scenes'), {
    browserType: 'instruments',
    browserCategory: 'ALL',
  })
  ok('a saved SCENES filter opens the Kits tab, the Category back on ALL')
}

console.log(`\n${checks} checks passed`)
