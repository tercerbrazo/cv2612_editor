// The fw-gate: the registry matches what each firmware release understands (read from its tags), the
// target resolves from the best evidence, and nothing a target lacks goes out or enters its CRC.
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'

const saved = new Map()
globalThis.localStorage = {
  getItem: (k) => (saved.has(k) ? saved.get(k) : null),
  setItem: (k, v) => saved.set(k, String(v)),
  removeItem: (k) => saved.delete(k),
}
const sent = []
const outputs = new Map([
  [
    'a',
    { id: 'a', name: 'a', state: 'connected', send: (m) => sent.push([...m]) },
  ],
])
Object.defineProperty(globalThis, 'navigator', {
  configurable: true,
  value: { requestMIDIAccess: async () => ({ outputs, inputs: new Map() }) },
})
globalThis.window = new EventTarget()

const { MidiCommands, SettingParamEnum } = await import('../src/enums.ts')
const F = await import('../src/utils/fwFeatures.ts')
const { resolveTarget, parseSavedTarget } = await import(
  '../src/utils/fwTarget.ts'
)
const { SETTING_PARAM_MIDI_CC, SETTINGS_CHANNEL, COMMANDS_CHANNEL } =
  await import('../src/utils/settingsCC.ts')
const { PARAM_NAMES } = await import('../src/utils/fwProtocol.gen.ts')
const { FW_VERSION_LATEST } = await import(
  '../src/utils/firmwareVersion.gen.ts'
)
const { calculate_crc32 } = await import('../src/utils/checksum.ts')
const { buildSyncMessages, crcMessages } = await import(
  '../src/utils/syncMessages.ts'
)

const history = JSON.parse(
  readFileSync(
    new URL('fixtures/fw-protocol-history.json', import.meta.url),
    'utf8',
  ),
)
const manifest = JSON.parse(
  readFileSync(
    new URL('../public/firmware/manifest.json', import.meta.url),
    'utf8',
  ),
)
const releases = Object.entries(history.releases)
let checks = 0
const eq = (a, b, msg) => {
  assert.deepEqual(a, b, msg)
  checks++
}

// the history is of the firmware these generated tables came from, and of every release offered
eq(
  history.main.settings,
  { ...SETTING_PARAM_MIDI_CC },
  'history main = settingsParams.gen.ts: regenerate fw-protocol-history.json (gen-fw-history.mjs)',
)
eq(
  history.main.commands,
  Object.fromEntries(
    Object.entries(MidiCommands).filter(([k]) => Number.isNaN(Number(k))),
  ),
  'history main = midiCommands.gen.ts: regenerate fw-protocol-history.json',
)
eq(
  history.main.params,
  PARAM_NAMES.map((n) => n.toUpperCase()),
  'history main = PARAM_NAMES',
)
for (const f of manifest.firmwares)
  assert.ok(
    f.version in history.releases,
    `catalog ${f.version} has no entry in fw-protocol-history.json: regenerate it`,
  )
eq(F.FW_FIRST, releases[0][0], 'FW_FIRST is the first release')
// a release that moved a channel or the CC layout would make the tables below mean other things
for (const [tag, r] of [...releases, ['main', history.main]]) {
  eq(r.settingsChannel, SETTINGS_CHANNEL, `${tag}: settings channel`)
  eq(r.paramCcOffset, history.main.paramCcOffset, `${tag}: PARAM_CC_OFFSET`)
}

// each tag = the first release that has it; 'next' = none has it
const firstWith = (has) => releases.find(([, r]) => has(r))?.[0] ?? 'next'
for (const [k, cc] of Object.entries(SETTING_PARAM_MIDI_CC)) {
  const id = SettingParamEnum[k]
  eq(
    F.PARAM_SINCE[id],
    firstWith((r) => r.settingCcs.includes(cc)),
    `setting ${k} (CC ${cc})`,
  )
}
for (const name of Object.keys(F.COMMAND_SINCE))
  eq(
    F.COMMAND_SINCE[name],
    firstWith((r) => r.commandCcs.includes(MidiCommands[name])),
    `command ${name}`,
  )
const settingIds = new Set(Object.values(SettingParamEnum))
for (const id of Object.keys(F.PARAM_SINCE).filter(
  (id) => !settingIds.has(id),
)) {
  eq(
    F.PARAM_SINCE[id],
    firstWith((r) => r.params.includes(id.toUpperCase())),
    `patch parameter ${id}`,
  )
  // settingsAsKnownBy projects settings only: a patch parameter some release lacks needs its own
  assert.equal(
    F.PARAM_SINCE[id],
    F.FW_FIRST,
    `${id} is newer than ${F.FW_FIRST}: give the CRC projection its neutral value first`,
  )
}
// both ways: a CC the firmware names and the registry lacks would go out untagged
for (const [tag, r] of [...releases, ['main', history.main]])
  for (const name of Object.keys(r.performance))
    eq(
      name in F.PERFORMANCE_SINCE,
      true,
      `${tag} handles ${name} (CC ${r.performance[name]}): tag it in PERFORMANCE_SINCE (fwFeatures.ts)`,
    )
for (const [name, [cc, since]] of Object.entries(F.PERFORMANCE_SINCE)) {
  eq(history.main.performance[name], cc, `performance ${name} on main`)
  eq(
    since,
    firstWith((r) => r.performance[name] === cc),
    `performance ${name}`,
  )
}
console.log(
  `ok - registry matches ${releases.length} releases + main: ${checks} checks`,
)

// order: main knows everything, 'next' only main, a release knows what came up to it
assert.ok(F.knows('main', 'next'))
assert.ok(!F.knows('v9.9', 'next'))
assert.ok(F.knows('v2.7', 'v2.7'))
assert.ok(!F.knows('v2.6', 'v2.7'))
assert.ok(F.knows('v2.10', 'v2.9'), 'v2.10 is after v2.9, not before')
assert.ok(!F.knows('v2.3', 'v2.5'))
console.log('ok - version order')

// every CC a full sync sends has a source; a CC in no table throws
const { state: vectorState } = await import('./vector-states.mjs')
const state = vectorState(true)
const sync = buildSyncMessages(state)
for (const [ch, cc] of sync) F.ccSource(ch, cc)
assert.throws(() => F.ccSource(0, 8), /in no firmware table/)
assert.throws(() => F.ccSource(COMMANDS_CHANNEL, 100), /in no firmware table/)
eq(
  F.ccSource(SETTINGS_CHANNEL, SETTING_PARAM_MIDI_CC.SPREAD),
  { kind: 'param', id: 'sp' },
  'spread CC',
)
eq(
  F.ccSource(COMMANDS_CHANNEL, MidiCommands.RELEASE_W),
  { kind: 'command', name: 'RELEASE_W' },
  'RELEASE_W',
)
eq(
  F.ccSource(3, 1),
  { kind: 'performance', name: 'MOD_W_CC' },
  'CC1 on a note channel',
)
console.log(`ok - ${sync.length} sync messages classified, unknown CCs refused`)

// the target: telemetry > newest saved > latest stable; a main pick outranks telemetry
eq(
  resolveTarget(null, null, 'v2.3'),
  { version: 'v2.3', from: 'stable', unknown: false },
  'nothing: stable',
)
eq(
  resolveTarget(null, { v: 1, version: 'v2.8', from: 'flash' }, 'v2.3').version,
  'v2.8',
  'flashed',
)
eq(
  resolveTarget('v2.5', { v: 1, version: 'v2.8', from: 'pick' }, 'v2.3').from,
  'telemetry',
  'telemetry first',
)
eq(
  resolveTarget('v2.5', { v: 1, version: 'main', from: 'pick' }, 'v2.3')
    .version,
  'main',
  'main pick',
)
eq(
  resolveTarget(null, { v: 1, version: null, from: 'flash' }, 'v2.3'),
  { version: F.FW_FIRST, from: 'flash', unknown: true },
  'no stamp',
)
eq(
  resolveTarget('garbage', null, 'v2.3').from,
  'stable',
  'unreadable telemetry',
)
eq(parseSavedTarget(null), { saved: null, problem: null }, 'nothing saved')
for (const bad of [
  '{',
  '{"v":1,"version":"2.8","from":"flash"}',
  '{"v":2}',
  '{"v":1,"version":"v2.8","from":"guess"}',
])
  assert.ok(
    parseSavedTarget(bad).problem,
    `unreadable saved target ${bad} says so`,
  )
eq(
  resolveTarget('v2.5', { v: 1, version: 'next', from: 'flash' }, 'v2.3')
    .version,
  'next',
  'a flashed test build outranks the release number it reports',
)
assert.ok(F.knows('next', 'next') && F.knows('next', 'v2.8'))
assert.ok(!F.knows('v2.8', 'next'), 'a release lacks what is not released')
assert.ok(!parseSavedTarget('{"v":1,"version":"next","from":"pick"}').problem)
console.log('ok - target resolution')

// the notice: one line naming the one firmware that has every control the target lacks
const { gateNoticeText, controlName } = await import(
  '../src/utils/fwGateText.ts'
)
const up = (k) => k.toUpperCase()
const at = (version) => ({ version, from: 'pick', unknown: false })
const SINCE = { a: 'v2.4', b: 'v2.7', c: 'v2.0', d: 'next' }
const released = { a: 'v2.4', b: 'v2.7', c: 'v2.0' }
eq(
  gateNoticeText(at('v2.7'), null, released, up),
  null,
  'nothing lacking: no notice',
)
const relText = gateNoticeText(at('v2.3'), null, released, up)
assert.ok(
  relText.startsWith('A and B (marked ⚠) need module firmware v2.7 or newer;'),
  relText,
)
assert.ok(relText.includes('set for v2.3') && relText.includes('not sent'))
assert.ok(
  gateNoticeText(at('v2.8'), 'v2.8-morph-opts (dcce56b)', SINCE, up).startsWith(
    'D (marked ⚠) needs module firmware v2.8-morph-opts (dcce56b);',
  ),
)
assert.ok(
  gateNoticeText(at('v2.3'), null, SINCE, up).includes(
    'need a firmware not released yet;',
  ),
)
eq(
  gateNoticeText(at('next'), null, SINCE, up),
  null,
  'the test build lacks none',
)
assert.ok(
  gateNoticeText(at('v2.0'), null, SINCE, up).startsWith(
    'A, B and D (marked ⚠)',
  ),
  'three or more names: commas, then "and"',
)
eq(
  controlName('sp'),
  'Spread',
  'the unit in parentheses is not part of the name',
)
eq(
  gateNoticeText(at('v2.3'), null)?.split(' (marked ⚠)')[0],
  'Spread and Morph',
  'the stable release lacks Spread and Morph, named as the editor shows them',
)
const lackingNow = Object.entries(F.PARAM_SINCE).filter(
  ([, s]) => !F.knows('v2.0', s),
)
const firstText = gateNoticeText(at('v2.0'), null) ?? ''
assert.ok(
  lackingNow.length > 0 &&
    lackingNow.every(([id]) => firstText.includes(controlName(id))),
  `the real table names every control a first release lacks: ${firstText}`,
)
console.log('ok - gate notice text')

// the version a flashed image carries: one stamp in the app section, else unknown
const { imageVersion, imageStamp, imageFromHex, flashedTarget } = await import(
  '../src/flasher/firmwareCatalog.ts'
)
const { FW_STAMP_PREFIX } = await import('../src/utils/firmwareVersion.gen.ts')
const { BOOT_START } = await import('../src/utils/bootProtocol.gen.ts')
const img = (...at) => {
  const mem = new Uint8Array(BOOT_START + 1024).fill(0xff)
  for (const [where, text] of at) mem.set(new TextEncoder().encode(text), where)
  return { mem, appBytes: BOOT_START, hasBootloader: false }
}
eq(imageVersion(img([100, `${FW_STAMP_PREFIX}2.12\0`])), 'v2.12', 'stamped')
eq(imageVersion(img()), null, 'no stamp')
const stamped = img([100, `${FW_STAMP_PREFIX}2.8-morph-opts\0`])
eq(
  flashedTarget(stamped, { version: 'v2.8', next: true }),
  'next',
  'test build',
)
eq(flashedTarget(stamped, { version: 'v2.8' }), 'v2.8', 'the stamp')
eq(flashedTarget(img(), { version: 'v2.6' }), 'v2.6', 'no stamp: the catalog')
eq(flashedTarget(img(), null), null, 'a file without a stamp')
eq(
  imageVersion(
    img([100, `${FW_STAMP_PREFIX}2.3\0`], [900, `${FW_STAMP_PREFIX}2.8\0`]),
  ),
  null,
  'two stamps',
)
eq(
  imageVersion(img([BOOT_START + 10, `${FW_STAMP_PREFIX}2.3\0`])),
  null,
  'a stamp in the boot section',
)
eq(imageVersion(img([100, `${FW_STAMP_PREFIX}2.3`])), null, 'no terminator')
for (const [body, want] of [
  ['2.8-scene', { version: 'v2.8', variant: '-scene' }],
  ['2.8-scene-p8', { version: 'v2.8', variant: '-scene-p8' }],
  ['2.8-scene-note-p4', { version: 'v2.8', variant: '-scene-note-p4' }],
  ['2.8', { version: 'v2.8', variant: '' }],
  ['2.8-', null],
  ['2.8-Scene', null],
])
  eq(
    imageStamp(img([100, `${FW_STAMP_PREFIX}${body}\0`])),
    want,
    `stamp ${body}`,
  )
// a variant build reads as its release line for every decision, its name kept apart
const variantHex = imageFromHex(
  readFileSync(
    new URL('./fixtures/variant-stamp.hex', import.meta.url),
    'utf8',
  ),
)
eq(
  imageStamp(variantHex),
  { version: 'v2.8', variant: '-scene' },
  'real variant image',
)
eq(imageVersion(variantHex), 'v2.8', 'real variant image: base version')
console.log('ok - image version stamp')

// CRC: a target without spread hashes the state as a module without spread
const spread = { ...state, settings: { ...state.settings, sp: 7 } }
// none: what v2.3 hashes, spread and morph (both newer) at their defaults
const none = { ...state, settings: { ...state.settings, sp: 0, mopt: 0 } }
const crcOf = (msgs) => msgs.map((m) => m[2])
eq(
  crcOf(crcMessages(spread, 'v2.3')),
  crcOf(crcMessages(none, 'v2.3')),
  'v2.3: spread out of the CRC',
)
assert.notDeepEqual(
  crcOf(crcMessages(spread, 'v2.7')),
  crcOf(crcMessages(none, 'v2.7')),
  'v2.7: spread in the CRC',
)
eq(
  calculate_crc32({
    ...spread,
    settings: F.settingsAsKnownBy('v2.3', spread.settings),
  }),
  calculate_crc32(none),
  'projection',
)
eq(spread.settings.sp, 7, 'the state keeps its spread')
const morph = { ...state, settings: { ...state.settings, mopt: 17 } }
const noMorph = { ...state, settings: { ...state.settings, mopt: 0 } }
eq(
  crcOf(crcMessages(morph, 'v2.8')),
  crcOf(crcMessages(noMorph, 'v2.8')),
  'v2.8: morph out of the CRC',
)
assert.notDeepEqual(
  crcOf(crcMessages(morph, 'main')),
  crcOf(crcMessages(noMorph, 'main')),
  'main: morph in the CRC',
)
console.log('ok - CRC follows the target')

// the wire: a CC the target lacks is not sent, and counted
const { default: MidiIO } = await import('../src/midi-io.ts')
const { fwTargetUi, saveTarget } = await import('../src/fwTargetStore.ts')
const { tabOwner } = await import('../src/tab-owner.ts')
await new Promise((r) => setTimeout(r, 20))
tabOwner.owns = true
MidiIO.setSpeedPreset('turbo')
MidiIO.chooseMidiOut('a')
const SPREAD = [SETTINGS_CHANNEL, SETTING_PARAM_MIDI_CC.SPREAD, 5]
const RELEASE = [COMMANDS_CHANNEL, MidiCommands.RELEASE_W, 0]
const PM = [SETTINGS_CHANNEL, SETTING_PARAM_MIDI_CC.PLAY_MODE, 1]
const wire = async (target) => {
  if (target) saveTarget(target, 'pick')
  sent.length = 0
  fwTargetUi.dropped = 0
  for (const m of [SPREAD, RELEASE, PM]) MidiIO.sendCC(...m)
  await MidiIO.whenIdle()
  return sent.map(([s, cc]) => `${s & 15}:${cc}`)
}
const k = ([ch, cc]) => `${ch}:${cc}`
eq(
  FW_VERSION_LATEST,
  'v2.3',
  'fixture: the latest stable lacks spread and RELEASE_W',
)
eq(await wire(null), [k(PM)], 'stable default: spread and RELEASE_W held back')
eq(fwTargetUi.dropped, 2, 'and counted')
eq(await wire('v2.5'), [k(RELEASE), k(PM)], 'v2.5: RELEASE_W, no spread')
eq(await wire('v2.7'), [k(SPREAD), k(RELEASE), k(PM)], 'v2.7: all')
eq(fwTargetUi.dropped, 0, 'none held back')
eq(await wire('main'), [k(SPREAD), k(RELEASE), k(PM)], 'main: all')
assert.throws(() => MidiIO.sendCC(0, 8, 1), /in no firmware table/)
console.log('ok - the wire carries only what the target knows')
