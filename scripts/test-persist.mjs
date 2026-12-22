// A saved editor state survives editor updates: migrations, factory bank refresh, and no silent wipe.
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { MidiChannelEnum } from '../src/enums.ts'
import {
  getParamMeta,
  getParamOptions,
  RESERVED_RECEIVE_CHANNELS,
} from '../src/utils/paramsHelpers.ts'
import {
  bootFrom,
  CURRENT_VERSION,
  factoryId,
  factoryLibrary,
  INIT_INSTRUMENT_ID,
  MIGRATIONS,
  OLDEST_READABLE,
  restoreState,
  withSsgOff,
} from '../src/utils/persist.ts'
import { sameInstrument } from '../src/utils/sameInstrument.ts'
import {
  SEQ_STEPS_MAX,
  TRANSPOSE_MAX,
  TRANSPOSE_MIN,
  TUNING_MAX,
  TUNING_MIN,
} from '../src/utils/settingsLimits.gen.ts'
import { FACTORY_SOUNDS } from './factory-bank.mjs'

const read = (p) => readFileSync(new URL(p, import.meta.url), 'utf8')
const bank = FACTORY_SOUNDS
const factory = factoryLibrary(bank)
const FRESH = { fresh: true }
const fresh = () => FRESH
// written through the UI by the version 15 editor (2b4a41d): one user instrument, two
// patches, channels pointing to it, to a factory instrument (Chimes B) and to Init
const rawV15 = read('./fixtures/state-v15.json')
const v15 = JSON.parse(rawV15)
assert.equal(v15.version, 15, 'the fixture is a version 15 save')
// every saved setting differs from its default here, so the test sees which one wins
const defaults = {
  settings: {
    ...Object.fromEntries(
      Object.entries(v15.settings).map(([k, v]) => [
        k,
        typeof v === 'number' ? v + 1 : v,
      ]),
    ),
    newSetting: 7,
  },
}
const clone = (o) => structuredClone(o)
const channels = (s) =>
  Object.values(s.patches).flatMap((p) => p.scenes.flatMap((sc) => sc.channels))
let checks = 0
const ok = (label) => {
  checks++
  console.log(`persist: ${label}`)
}

// the version is the migration count, so a bump without a migration cannot be written
assert.equal(CURRENT_VERSION, OLDEST_READABLE + MIGRATIONS.length)
const versionDecls = read('../src/context.tsx').match(/\bCURRENT_VERSION\s*=/g)
assert.equal(
  versionDecls,
  null,
  'context.tsx must not declare its own CURRENT_VERSION',
)
assert.equal(
  read('../src/context.tsx').match(/version\s*!==?\s*CURRENT_VERSION/g),
  null,
  'no version gate besides restoreState',
)
ok(
  `version ${CURRENT_VERSION} = ${OLDEST_READABLE} + ${MIGRATIONS.length} migrations, declared only in persist.ts`,
)

// factory ids: stable, unique, Init keeps its id
const ids = Object.keys(factory)
assert.equal(ids.length, bank.length, 'one factory id per bank instrument')
assert.equal(new Set(ids).size, ids.length, 'factory ids are unique')
assert.equal(factoryId('Init'), INIT_INSTRUMENT_ID)
assert.deepEqual(
  Object.keys(factoryLibrary(bank)),
  ids,
  'factory ids are the same on every boot',
)
ok(`${ids.length} factory ids, stable and unique, Init = ${INIT_INSTRUMENT_ID}`)

// the real v15 save
{
  const r = restoreState(clone(v15), factory, defaults)
  assert.ok(r.ok, `v15 restores: ${r.reason}`)
  const s = r.state
  assert.equal(s.version, CURRENT_VERSION)
  assert.equal(r.dangling, 0, 'no channel lost its instrument')
  assert.equal(v15.browserCategory, '', 'the fixture saved no category')
  assert.equal(
    s.browserCategory,
    'ALL',
    'a save from before categories shows the whole library, not none of it',
  )
  const mineBefore = Object.values(v15.library).filter((e) => !e.system)
  const mineAfter = Object.values(s.library).filter((e) => !e.system)
  assert.equal(mineBefore.length, 1, 'the fixture has one user instrument')
  assert.deepEqual(
    mineAfter,
    withSsgOff(mineBefore),
    'user instruments come through untouched, same ids, SSG-EG off',
  )
  assert.equal(
    Object.values(s.library).filter((e) => e.system).length,
    bank.length,
    "the factory bank is this build's",
  )
  assert.deepEqual(
    Object.keys(s.patches),
    Object.keys(v15.patches),
    'every patch kept',
  )
  assert.deepEqual(
    Object.values(s.patches).map((p) => p.name),
    ['Init', 'Fixture Patch'],
  )
  assert.equal(s.pid, v15.pid)
  for (const ch of channels(s))
    assert.ok(ch.origin in s.library, `origin ${ch.origin} resolves`)
  const before = channels(v15),
    after = channels(s)
  before.forEach((ch, i) => {
    const { origin: _o, ...sound } = ch
    const { origin: _n, ...soundAfter } = after[i]
    assert.deepEqual(
      soundAfter,
      withSsgOff(sound),
      `channel ${i} sounds the same`,
    )
    assert.equal(
      s.library[after[i].origin].name,
      v15.library[ch.origin].name,
      `channel ${i} keeps its instrument name`,
    )
  })
  const chimes = after.find((ch) => ch.origin === factoryId('Chimes B'))
  assert.ok(chimes, 'the Chimes B channel now points to the stable factory id')
  assert.ok(
    sameInstrument(chimes, s.library[chimes.origin].instrument),
    'Chimes B is not shown as edited',
  )
  assert.equal(s.settings.newSetting, 7, 'settings added later are backfilled')
  for (const [k, v] of Object.entries(v15.settings))
    assert.deepEqual(
      s.settings[k],
      v,
      `saved setting ${k} wins over its default`,
    )
  ok(
    'the real v15 save loads: user instrument, both patches, every channel and its instrument name',
  )
}

// 19: every operator saved before SSG-EG gets it off, and one saved with it keeps it
{
  const r = restoreState(clone(v15), factory, defaults)
  const ops = [
    ...Object.values(r.state.library).flatMap((e) => e.instrument.operators),
    ...channels(r.state).flatMap((ch) => ch.operators),
  ]
  assert.ok(ops.length > 4 * 24, `only ${ops.length} operators looked at`)
  assert.ok(
    ops.every((o) => o.ssg === 0),
    'an operator saved before SSG-EG must load with it off',
  )
  const saved = clone(r.state)
  const ch = Object.values(saved.patches)[1].scenes[2].channels[4]
  ch.operators[3].ssg = 13
  const again = restoreState(saved, factory, defaults)
  assert.ok(again.ok, again.reason)
  assert.equal(
    Object.values(again.state.patches)[1].scenes[2].channels[4].operators[3]
      .ssg,
    13,
    'SSG-EG saved by this version comes back',
  )
  const bad = clone(r.state)
  Object.values(bad.patches)[1].scenes[0].channels[0].operators[0].ssg = 16
  assert.equal(
    restoreState(bad, factory, defaults).ok,
    false,
    'SSG-EG 16 is no value the field can hold: the save is refused',
  )
  assert.deepEqual(
    withSsgOff({ operators: [{ ssg: 9 }, {}] }),
    { operators: [{ ssg: 9 }, { ssg: 0 }] },
    'withSsgOff fills only the operators without one',
  )
  ok('version 19: SSG-EG off in older saves, kept in new ones, range-checked')
}

// factory changes reach existing users; a removed one does not break their channels
{
  const extra = factoryLibrary([...bank, { ...bank[1], name: 'Brand New' }])
  const r = restoreState(clone(v15), extra, defaults)
  assert.ok(
    r.ok && factoryId('Brand New') in r.state.library,
    'a new factory instrument shows up',
  )
  const shrunk = factoryLibrary(bank.filter((i) => i.name !== 'Chimes B'))
  const r2 = restoreState(clone(v15), shrunk, defaults)
  assert.ok(r2.ok)
  const lost = channels(v15).filter(
    (ch) => v15.library[ch.origin].name === 'Chimes B',
  ).length
  assert.ok(lost > 0)
  assert.equal(
    r2.dangling,
    lost,
    'every channel of the removed instrument is counted',
  )
  for (const ch of channels(r2.state)) assert.ok(ch.origin in r2.state.library)
  const edited = clone(v15)
  const sysEntry = Object.values(edited.library).find(
    (e) => e.name === 'Chimes B',
  )
  sysEntry.instrument.fb = (sysEntry.instrument.fb + 1) % 8
  const r3 = restoreState(edited, factory, defaults)
  assert.deepEqual(
    r3.state.library[factoryId('Chimes B')],
    factory[factoryId('Chimes B')],
    "a saved factory entry never shadows the build's",
  )
  ok(
    `factory: additions appear, a removal re-points ${lost} channels to Init, saved copies never shadow it`,
  )
}

// a restored state saved again restores to the same thing
{
  const once = restoreState(clone(v15), factory, defaults).state
  const twice = restoreState(
    JSON.parse(JSON.stringify(once)),
    factory,
    defaults,
  )
  assert.ok(twice.ok)
  assert.deepEqual(twice.state, once)
  ok('restore is idempotent: a saved current-version state loads unchanged')
}

// anything unreadable is kept, never replaced by the fresh state
{
  // the reason is what the user reads
  const why = (v) =>
    restoreState({ ...clone(v15), version: v }, factory, defaults).reason
  assert.match(
    why(CURRENT_VERSION + 1),
    /newer editor/,
    'a save from a newer editor says so',
  )
  assert.match(
    why(OLDEST_READABLE - 1),
    /older than this editor can read/,
    'a too-old save says so',
  )
  const userEntry = (x) => Object.values(x.library).find((e) => !e.system)
  const broken = (edit) => {
    const x = clone(v15)
    edit(x)
    return x
  }
  const cases = {
    'too old': { ...clone(v15), version: OLDEST_READABLE - 1 },
    'from a newer editor': { ...clone(v15), version: CURRENT_VERSION + 1 },
    'no version': (({ version: _v, ...rest }) => rest)(clone(v15)),
    'pid missing': { ...clone(v15), pid: 'nope' },
    'truncated patch': { ...clone(v15), patches: { [v15.pid]: { name: 'x' } } },
    'not an object': [1, 2],
    // each of these passed the old top-level check and then rendered a blank page
    'selection out of range': broken((x) => {
      x.selection = [{ sid: 7, cid: 0 }]
    }),
    'a library entry with no name': broken((x) => {
      delete userEntry(x).name
    }),
    'a patch with no routing': broken((x) => {
      delete x.patches[x.pid].routing
    }),
    'a channel missing a parameter': broken((x) => {
      delete x.patches[x.pid].scenes[1].channels[4].fb
    }),
    'an operator missing': broken((x) => {
      x.patches[x.pid].scenes[0].channels[0].operators.pop()
    }),
    'five voices': broken((x) => {
      x.patches[x.pid].scenes[2].channels.pop()
    }),
    'a text parameter': broken((x) => {
      x.patches[x.pid].scenes[3].channels[2].operators[1].tl = '9'
    }),
    'a binding past the parameters': broken((x) => {
      x.bindings[1] = [999]
    }),
    'a setting of the wrong type': broken((x) => {
      x.settings.pm = 'POLY'
    }),
    // each of these loaded, showed the value, and sent the module a clamped other one
    'an algorithm past 7': broken((x) => {
      x.patches[x.pid].scenes[0].channels[0].al = 50
    }),
    'a level past 127': broken((x) => {
      x.patches[x.pid].scenes[0].channels[0].operators[0].tl = 999
    }),
    'a negative multiplier': broken((x) => {
      x.patches[x.pid].scenes[1].channels[3].operators[2].mul = -3
    }),
    'a fractional attack': broken((x) => {
      x.patches[x.pid].scenes[2].channels[5].operators[3].ar = 2.5
    }),
    'a routing past both outputs': broken((x) => {
      x.patches[x.pid].routing[2] = 7
    }),
    'a scene lfo past 7': broken((x) => {
      x.patches[x.pid].scenes[3].lfo = 9
    }),
    'a library entry with feedback past 7': broken((x) => {
      userEntry(x).instrument.fb = 8
    }),
  }
  for (const [label, saved] of Object.entries(cases)) {
    const r = restoreState(saved, factory, defaults)
    assert.equal(r.ok, false, `${label} must not load`)
    assert.ok(r.reason, `${label} says why`)
    const raw = JSON.stringify(saved)
    const b = bootFrom(raw, factory, defaults, fresh)
    assert.equal(b.state, FRESH, `${label}: boots fresh`)
    assert.equal(b.unreadable, raw, `${label}: the save is kept byte for byte`)
  }
  const junk = bootFrom('{"version": 15, ', factory, defaults, fresh)
  assert.equal(junk.unreadable, '{"version": 15, ', 'broken JSON is kept too')
  const none = bootFrom(null, factory, defaults, fresh)
  assert.deepEqual(
    [none.state, none.unreadable],
    [FRESH, null],
    'no save: fresh, nothing to rescue',
  )
  const good = bootFrom(rawV15, factory, defaults, fresh)
  assert.equal(good.unreadable, null)
  assert.notEqual(good.state, FRESH, 'a readable save is not replaced')
  ok(
    `${Object.keys(cases).length + 1} unreadable saves boot fresh and are kept byte for byte`,
  )
}

// a save from before the module's limits loads inside them, or VERIFY could never match
{
  const saved = clone(v15)
  saved.settings = {
    ...saved.settings,
    tr: 0,
    tu: 127,
    stp: 40,
    pbu: 99,
    lb: 127,
  }
  const r = restoreState(saved, factory, defaults)
  assert.ok(r.ok)
  const { tr, tu, stp, pbu, lb } = r.state.settings
  assert.deepEqual(
    { tr, tu, stp, pbu, lb },
    { tr: TRANSPOSE_MIN, tu: TUNING_MAX, stp: SEQ_STEPS_MAX, pbu: 24, lb: 127 },
  )
  for (const [id, lo, hi] of [
    ['tr', TRANSPOSE_MIN, TRANSPOSE_MAX],
    ['tu', TUNING_MIN, TUNING_MAX],
    ['stp', 0, SEQ_STEPS_MAX],
  ]) {
    const { min, max } = getParamMeta(id)
    assert.deepEqual(
      [min, max],
      [lo, hi],
      `${id}: the control's range is the module's`,
    )
  }
  ok(
    `out-of-range settings load clamped to the firmware's limits (tr ${TRANSPOSE_MIN}..${TRANSPOSE_MAX}, tu ${TUNING_MIN}..${TUNING_MAX}, stp ..${SEQ_STEPS_MAX})`,
  )
}

// the receive channels the module reads as settings and commands: a save on one restores the default
for (const rc of RESERVED_RECEIVE_CHANNELS) {
  const saved = clone(v15)
  saved.settings.rc = rc
  const r = restoreState(saved, factory, {
    settings: { rc: MidiChannelEnum.OMNI },
  })
  assert.ok(r.ok, r.reason)
  assert.deepEqual(
    [r.state.settings.rc, r.adjusted],
    [MidiChannelEnum.OMNI, [`rc ${rc}→${MidiChannelEnum.OMNI}`]],
    `a save on reserved channel ${rc + 1} restores OMNI and says so`,
  )
}
for (const { value } of getParamOptions('rc')) {
  const saved = clone(v15)
  saved.settings.rc = value
  const r = restoreState(saved, factory, {
    settings: { rc: MidiChannelEnum.OMNI },
  })
  assert.equal(
    r.state.settings.rc,
    value,
    `offered channel ${value} restores as saved`,
  )
}
ok(
  `a save on a reserved receive channel (${RESERVED_RECEIVE_CHANNELS.map((c) => c + 1).join(', ')}) restores OMNI and lists it; the ${getParamOptions('rc').length} offered ones restore as saved`,
)

console.log(`persist: ${checks} groups passed`)
