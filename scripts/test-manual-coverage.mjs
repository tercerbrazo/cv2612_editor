// Every user-facing editor surface and firmware behaviour is explained in the tutorial: each
// System panel, bar action, data-ui control in src/, MIDI command, setting, play mode and LED event has a marker.
import assert from 'node:assert/strict'
import { readdirSync, readFileSync } from 'node:fs'
import { TITLE } from '../src/section-actions.ts'
import { MidiChannelEnum } from '../src/utils/fwEnums.gen.ts'
import { MidiCommands } from '../src/utils/midiCommands.gen.ts'
import { PLAY_MODE_NAMES, PlayModeEnum } from '../src/utils/playModes.gen.ts'
import {
  LED_EVENTS,
  SETTING_PARAM_MIDI_CC,
} from '../src/utils/settingsParams.gen.ts'

// surfaces the tutorial leaves out on purpose: id → reason (printed on every run)
const LEFT_OUT = {
  'tuning-check': 'admin-only (#admin) until measured on a real module',
  'cmd:TOGGLE_DEBUG':
    'telemetry stream for the bench Monitor and its bridge, not a player feature',
  'setting:PORTAMENTO':
    'stored and clamped but never read by the firmware (no portamento exists)',
}
// documented nowhere yet, waiting for the manual owner: id → what is missing (printed on every run)
const UNDOCUMENTED = {
  'fw-target':
    "System's Module firmware row: which firmware the editor speaks to, and why a control it lacks is disabled",
  'cmd:CLEAR_SEQ':
    "the sequencer's × (Clear every step) in Module; the manual mentions the grid, not how to empty it",
  'setting:SEQ_STEPS':
    'the sequence length (stp, last step index, default 5 = 6 steps); the manual only says the grid is 16 steps',
}

const SRC = new URL('../src/', import.meta.url)
const sources = readdirSync(SRC, { recursive: true })
  .filter((f) => /\.tsx?$/.test(f))
  .map((f) => [f, readFileSync(new URL(f, SRC), 'utf8')])

const panels = sources.flatMap(([, text]) =>
  [...text.matchAll(/<Panel\s+id="([^"]+)"/g)].map((m) => m[1]),
)
const panelTags = sources.reduce(
  (n, [, text]) => n + (text.match(/<Panel\b/g) ?? []).length,
  0,
)
assert.equal(
  panels.length,
  panelTags,
  `${panelTags} <Panel> tags but ${panels.length} ids read: a panel without a literal id escapes this check`,
)
assert.ok(panels.length > 0, 'no <Panel id=…> found under src/')

const titleText = readFileSync(new URL('section-actions.ts', SRC), 'utf8')
const block = titleText.match(/export const TITLE = \{([\s\S]*?)\n\} as const/)
assert.ok(block, 'src/section-actions.ts lost its TITLE map')
const actions = [...block[1].matchAll(/^ {2}(\w+):/gm)].map((m) => m[1])
assert.deepEqual(
  actions.toSorted(),
  Object.keys(TITLE).toSorted(),
  'the TITLE keys read from the text differ from the imported TITLE',
)

const GEN = new URL('../src/utils/', import.meta.url)
const genText = (f) => readFileSync(new URL(f, GEN), 'utf8')
// members of `export enum NAME { … }` in a generated file, read as text: the second count
const enumText = (file, name) => {
  const body = genText(file).match(
    new RegExp(`export enum ${name} \\{\\n([\\s\\S]*?)\\n\\}`),
  )
  assert.ok(body, `${file}: no enum ${name}`)
  return [...body[1].matchAll(/^ {2}([A-Z][A-Z0-9_]*) = \d+,$/gm)].map(
    (m) => m[1],
  )
}
const enumKeys = (e) => Object.keys(e).filter((k) => Number.isNaN(+k))
const sameNames = (imported, read, what) => {
  assert.ok(imported.length > 0, `${what}: none imported`)
  assert.deepEqual(
    imported.toSorted(),
    read.toSorted(),
    `${what}: the imported names and the ones read from the generated text differ`,
  )
  return imported
}
const commands = sameNames(
  enumKeys(MidiCommands),
  enumText('midiCommands.gen.ts', 'MidiCommands'),
  'MidiCommands',
)
const modesBlock = genText('playModes.gen.ts').match(
  /export const PlayModeEnum = \{\n([\s\S]*?)\n\} as const/,
)
assert.ok(modesBlock, 'playModes.gen.ts: no PlayModeEnum')
const modes = sameNames(
  Object.keys(PlayModeEnum),
  [...modesBlock[1].matchAll(/^ {2}([A-Z][A-Z0-9_]*): \d+,$/gm)].map(
    (m) => m[1],
  ),
  'PlayModeEnum',
)
assert.deepEqual(
  [...PLAY_MODE_NAMES],
  Object.keys(PlayModeEnum).sort((a, b) => PlayModeEnum[a] - PlayModeEnum[b]),
  'PLAY_MODE_NAMES is not PlayModeEnum in value order',
)
sameNames(
  enumKeys(MidiChannelEnum),
  enumText('fwEnums.gen.ts', 'MidiChannelEnum'),
  'MidiChannelEnum',
)
const settingsBlock = genText('settingsParams.gen.ts').match(
  /export const SETTING_PARAM_MIDI_CC = \{\n([\s\S]*?)\n\} as const/,
)
assert.ok(settingsBlock, 'settingsParams.gen.ts: no SETTING_PARAM_MIDI_CC')
const settings = sameNames(
  Object.keys(SETTING_PARAM_MIDI_CC),
  [...settingsBlock[1].matchAll(/^ {2}([A-Z][A-Z0-9_]*): \d+,$/gm)].map(
    (m) => m[1],
  ),
  'SETTING_PARAM_MIDI_CC',
)
const fwTopics = [
  ...commands.map((n) => `cmd:${n}`),
  ...settings.map((n) => `setting:${n}`),
  ...modes.map((n) => `mode:${n}`),
  ...Object.keys(LED_EVENTS).map((n) => `led:${n}`),
]

// controls marked in the code itself: data-ui="…" on an element; counted twice so a marker
// written another way (template, spread) fails here instead of escaping
const controls = sources.flatMap(([, text]) =>
  [...text.matchAll(/\sdata-ui="([a-z][\w-]*)"/g)].map((m) => m[1]),
)
const controlAttrs = sources.reduce(
  (n, [, text]) => n + (text.match(/data-ui=/g) ?? []).length,
  0,
)
assert.equal(
  controls.length,
  controlAttrs,
  `${controlAttrs} data-ui attributes in src/ but ${controls.length} literal ids read`,
)

const surfaces = [...panels, ...actions, ...controls, ...fwTopics]
assert.equal(
  new Set(surfaces).size,
  surfaces.length,
  `a panel id repeats an action name: ${surfaces}`,
)

const html = readFileSync(
  new URL('../public/manual-doc.html', import.meta.url),
  'utf8',
)
const marked = new Set(
  [...html.matchAll(/\sdata-ui="([^"]+)"/g)].flatMap((m) => m[1].split(/\s+/)),
)
// the tutorial's own firmware facts (injected by gen_manual_data.py) must name the same things
const fw = JSON.parse(
  html.match(
    /<script id="fw-data" type="application\/json">([\s\S]*?)<\/script>/,
  )[1],
)
assert.deepEqual(
  fw.modes.map((m) => m.name),
  modes,
  "the tutorial's fw-data play modes differ from the firmware's: run gen_manual_data.py --inject",
)
const ledStyle = html.match(/<style id="fw-style">([^<]*)<\/style>/)
assert.ok(ledStyle, 'no <style id="fw-style"> in the tutorial')
const ledVars = [...ledStyle[1].matchAll(/--led-([a-z]+):/g)]
  .map((m) => m[1])
  .filter((n) => !modes.includes(n.toUpperCase()))
assert.deepEqual(
  ledVars.toSorted(),
  Object.keys(LED_EVENTS).toSorted(),
  "the tutorial's LED event colours differ from the firmware's: run gen_manual_data.py --inject",
)
assert.deepEqual(
  fw.midi.commands.map((c) => c.cc).toSorted(),
  commands.map((n) => MidiCommands[n]).toSorted(),
  "the tutorial's MIDI table lists other commands than the firmware: run gen_manual_data.py --inject",
)
assert.deepEqual(
  fw.midi.settings.map((s) => s.cc).toSorted(),
  Object.values(SETTING_PARAM_MIDI_CC).toSorted(),
  "the tutorial's MIDI table lists other settings than the firmware: run gen_manual_data.py --inject",
)

const both = Object.keys(UNDOCUMENTED).filter((s) => s in LEFT_OUT)
assert.deepEqual(both, [], `listed as left out and as undocumented: ${both}`)
const missing = surfaces.filter(
  (s) => !(s in LEFT_OUT) && !(s in UNDOCUMENTED) && !marked.has(s),
)
assert.deepEqual(
  missing,
  [],
  `editor surfaces or firmware behaviours the tutorial never explains (add data-ui="…" to the text that does, or list them in LEFT_OUT with a reason): ${missing.join(', ')}`,
)
const nowDocumented = Object.keys(UNDOCUMENTED).filter((s) => marked.has(s))
assert.deepEqual(
  nowDocumented,
  [],
  `marked in the tutorial but still listed in UNDOCUMENTED: ${nowDocumented}`,
)
const stale = [...marked].filter((s) => !surfaces.includes(s))
assert.deepEqual(
  stale,
  [],
  `data-ui markers naming no editor surface: ${stale}`,
)
const leftStale = [
  ...Object.keys(LEFT_OUT),
  ...Object.keys(UNDOCUMENTED),
].filter((s) => !surfaces.includes(s))
assert.deepEqual(
  leftStale,
  [],
  `LEFT_OUT or UNDOCUMENTED names no editor surface: ${leftStale}`,
)

for (const [id, why] of Object.entries(LEFT_OUT))
  console.log(`  left out: ${id}: ${why}`)
for (const [id, why] of Object.entries(UNDOCUMENTED))
  console.log(`  UNDOCUMENTED: ${id}: ${why}`)
const skipped = Object.keys(LEFT_OUT).length + Object.keys(UNDOCUMENTED).length
console.log(
  `ok - manual coverage: ${panels.length} panels, ${actions.length} bar actions, ${controls.length} marked controls, ${commands.length} commands, ${settings.length} settings, ${modes.length} play modes, ${Object.keys(LED_EVENTS).length} LED events; ${surfaces.length - skipped} explained, ${Object.keys(LEFT_OUT).length} left out on purpose, ${Object.keys(UNDOCUMENTED).length} undocumented`,
)
