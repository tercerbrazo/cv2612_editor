// Relations between two runs instead of known answers: round trips, invariants under
// export/import, an independent decoder of the sync stream, and chip symmetries.
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import * as Y from '../src/audio/ym2612.js'
import {
  CHANNEL_PARAMS,
  MidiCommands,
  OPERATOR_PARAMS,
  SettingParamEnum,
} from '../src/enums.ts'
import { ALL_CATEGORIES } from '../src/utils/categories.ts'
import { calculate_crc32 } from '../src/utils/checksum.ts'
import { DEFAULT_BANK } from '../src/utils/defaultBank.gen.ts'
import { heardDetune } from '../src/utils/detune.ts'
import { copyName, freeName } from '../src/utils/names.ts'
import {
  getParamBindingIndex,
  getParamMeta,
  getParamOptions,
  RESERVED_RECEIVE_CHANNELS,
} from '../src/utils/paramsHelpers.ts'
import {
  encodePatchFile,
  placeOrigins,
  readPatchFile,
} from '../src/utils/patchFile.ts'
import {
  CURRENT_VERSION,
  factoryLibrary,
  INIT_INSTRUMENT_ID,
  restoreState,
} from '../src/utils/persist.ts'
import { readInstrumentFile } from '../src/utils/readInstrumentFile.ts'
import { sameInstrument } from '../src/utils/sameInstrument.ts'
import { SETTING_PARAM_MIDI_CC } from '../src/utils/settingsCC.ts'
import {
  decodeInstrumentLink,
  encodeInstrumentLink,
  placeInLibrary,
} from '../src/utils/shareLink.ts'
import { buildSyncMessages } from '../src/utils/syncMessages.ts'
import { writeDmp } from '../src/utils/writeDmp.ts'
import { FACTORY_SOUNDS } from './factory-bank.mjs'
import { ENCODE } from './instrument-fixtures.mjs'

const ok = (name) => console.log(`ok - ${name}`)

let a = 2612
const rnd = () => {
  a = (a + 0x6d2b79f5) >>> 0
  let t = a
  t = Math.imul(t ^ (t >>> 15), t | 1)
  t ^= t + Math.imul(t ^ (t >>> 7), t | 61)
  return ((t ^ (t >>> 14)) >>> 0) / 4294967296
}
const int = (n) => Math.floor(rnd() * n)
// the range's ends a third of the time: that is where masks and shifts break
const value = (p) => {
  const { min, max } = getParamMeta(p)
  const r = rnd()
  return r < 0.15 ? min : r < 0.3 ? max : min + int(max - min + 1)
}
// a state the editor makes: a menu setting holds one of its menu's values
const settingValue = (k) => {
  const offered = getParamOptions(k).map((o) => o.value)
  return offered.length ? offered[int(offered.length)] : value(k)
}
const randomOp = () =>
  Object.fromEntries(OPERATOR_PARAMS.map((k) => [k, value(k)]))
const randomInstrument = () => ({
  ...Object.fromEntries(CHANNEL_PARAMS.map((k) => [k, value(k)])),
  operators: [0, 1, 2, 3].map(randomOp),
})
// detune 7 is -0 on the chip, the same as 3: readers hand back 3
const dt73 = (inst) => ({
  ...inst,
  operators: inst.operators.map((o) => ({
    ...o,
    det: heardDetune(o.det),
  })),
})

const SETTINGS = Object.values(SettingParamEnum)
const BINDABLE = [
  ...['lfo', 'al', 'fb', 'ams', 'fms'].map((id) => getParamBindingIndex(id, 0)),
  ...OPERATOR_PARAMS.flatMap((id) =>
    [0, 1, 2, 3].map((o) => getParamBindingIndex(id, o)),
  ),
].filter((b) => b !== undefined)
const bank = FACTORY_SOUNDS
const factory = factoryLibrary(bank)
const init = factory[INIT_INSTRUMENT_ID].instrument
const NAMES = [
  'Bass',
  'Bass (2)',
  'Lead',
  '🎹 Keys',
  'Pad (7)',
  'Init',
  'Ñandú',
]

// user ids are random UUIDs in the app: two editors never share one
const randomState = (user = 'u') => {
  const library = { ...factory }
  const ids = Object.keys(factory)
  for (let i = 0; i < 1 + int(5); i++) {
    const id = `${user}${i}`
    ids.push(id)
    library[id] = {
      id,
      name: NAMES[int(NAMES.length)],
      system: false,
      instrument: randomInstrument(),
    }
  }
  const channel = () => {
    const origin = ids[int(ids.length)]
    const sound =
      rnd() < 0.5
        ? structuredClone(library[origin].instrument)
        : randomInstrument()
    return { ...sound, origin }
  }
  const patches = {}
  for (let p = 0; p < 1 + int(3); p++)
    patches[`p${p}`] = {
      id: `p${p}`,
      name: NAMES[int(NAMES.length)],
      routing: Array.from({ length: 6 }, () => value('lr')),
      scenes: Array.from({ length: 4 }, () => ({
        lfo: value('lfo'),
        channels: Array.from({ length: 6 }, channel),
      })),
    }
  const bindings = [[], [], []]
  for (const b of BINDABLE) {
    const axis = int(5)
    if (axis < 3) bindings[axis].push(b)
  }
  return {
    version: CURRENT_VERSION,
    bindings,
    settings: {
      ...Object.fromEntries(SETTINGS.map((k) => [k, settingValue(k)])),
      sequence: Array.from({ length: 6 }, () =>
        Array.from({ length: 16 }, () => int(2)),
      ),
    },
    library,
    bank: { size: DEFAULT_BANK.length, overrides: {}, name: '', file: '' },
    patches,
    pid: 'p0',
    selection: [{ sid: 0, cid: 0 }],
    browserOn: false,
    browserCategory: ALL_CATEGORIES,
    browserType: 'instruments',
  }
}

// --- instrument files: write → read, and every format reads the same sound ---
{
  const ROUNDS = 2000
  for (let n = 0; n < ROUNDS; n++) {
    const inst = randomInstrument()
    const dmp = readInstrumentFile('x.dmp', new Uint8Array(writeDmp(inst)))
    assert.deepEqual(
      dmp.notes,
      [],
      `.dmp export of ${JSON.stringify(inst)} reads with losses`,
    )
    assert.deepEqual(
      dmp.instrument,
      dt73(inst),
      `.dmp round trip differs:\n wrote ${JSON.stringify(inst)}\n read  ${JSON.stringify(dmp.instrument)}`,
    )
    for (const [fmt, ext] of [
      ['vgi', 'vgi'],
      ['fui', 'fui'],
      ['fuiLegacy', 'fui'],
      ['tfi', 'tfi'],
    ]) {
      const got = readInstrumentFile(`x.${ext}`, ENCODE[fmt](inst))
      assert.deepEqual(
        got.notes,
        [],
        `${fmt}: losses reading ${JSON.stringify(inst)}`,
      )
      // TFI has no AM, FMS or AMS
      const want =
        fmt === 'tfi'
          ? {
              ...inst,
              ams: 0,
              fms: 0,
              operators: inst.operators.map((o) => ({ ...o, am: 0 })),
            }
          : inst
      assert.deepEqual(
        got.instrument,
        dt73(want),
        `${fmt} reads another sound than .dmp:\n file ${JSON.stringify(want)}\n read ${JSON.stringify(got.instrument)}`,
      )
    }
  }
  // my own export, imported again, is the entry it came from (7 and 3 are one sound)
  let reused = 0
  for (let n = 0; n < 500; n++) {
    const inst = randomInstrument()
    const op = inst.operators[int(4)]
    op.det = rnd() < 0.5 ? 7 : op.det
    const back = readInstrumentFile('Mine.dmp', new Uint8Array(writeDmp(inst)))
    assert.deepEqual(
      placeInLibrary(
        [{ id: 'mine', name: 'Mine', instrument: inst }],
        back.name,
        back.instrument,
      ),
      { reuse: 'mine' },
      `re-importing my .dmp of ${JSON.stringify(inst)} adds a copy`,
    )
    reused++
  }
  // sameInstrument: detune 3 and 7 are one sound; any other change is another sound
  for (let n = 0; n < 500; n++) {
    const inst = randomInstrument()
    const o = int(4)
    const swapped = structuredClone(inst)
    const d = swapped.operators[o].det
    swapped.operators[o].det = d === 3 ? 7 : d === 7 ? 3 : d
    assert.ok(
      sameInstrument(inst, swapped),
      `detune 3/7 on op ${o} reads as another sound`,
    )
    const k = OPERATOR_PARAMS[int(OPERATOR_PARAMS.length)]
    const other = structuredClone(inst)
    const was = other.operators[o][k]
    other.operators[o][k] =
      (was + 1 + int(getParamMeta(k).max)) % (getParamMeta(k).max + 1)
    if (k === 'det' && heardDetune(other.operators[o][k]) === heardDetune(was))
      continue
    assert.ok(
      !sameInstrument(inst, other),
      `op ${o} ${k} ${was} → ${other.operators[o][k]} reads as the same sound`,
    )
  }
  ok(
    `instrument files: ${reused} re-imports of an own .dmp export reuse the entry; ${ROUNDS} random instruments survive .dmp write → read, and .vgi/.fui/old .fui/.tfi read the same sound`,
  )
}

// --- share link: encode → decode is the identity; any flipped bit is refused ---
{
  const names = [
    'a',
    'Ñandú',
    '🎹 Keys',
    '日本語の音色',
    'é',
    'two  spaces',
    'x'.repeat(60),
    `${'x'.repeat(58)}🎹`,
    '🎹'.repeat(60),
  ]
  let flips = 0
  for (let n = 0; n < 300; n++) {
    const inst = randomInstrument()
    const name = names[n % names.length]
    const token = encodeInstrumentLink(name, inst)
    assert.deepEqual(
      decodeInstrumentLink(token),
      { name, instrument: inst },
      `link round trip of ${JSON.stringify(name)} differs`,
    )
    if (n % 10) continue
    const bytes = Buffer.from(token.slice(2), 'base64url')
    for (let bit = 0; bit < bytes.length * 8; bit++) {
      const bad = Buffer.from(bytes)
      bad[bit >> 3] ^= 0x80 >> (bit & 7)
      assert.throws(
        () => decodeInstrumentLink(`2.${bad.toString('base64url')}`),
        `bit ${bit} flipped in ${token} still decodes`,
      )
      flips++
    }
  }
  // a longer name is cut to NAME_MAX characters, never inside one, and the cut decodes
  const cut = (name) => [...name.trim()].slice(0, 60).join('')
  for (const name of [
    `${'x'.repeat(59)}🎹 more`,
    `${'🎹'.repeat(61)}`,
    `  ${'é'.repeat(59)}👍🏽 tail`,
    `${'x'.repeat(58)} 🎹 trailing`,
  ]) {
    const got = decodeInstrumentLink(
      encodeInstrumentLink(name, randomInstrument()),
    ).name
    assert.ok(
      !got.includes('\uFFFD'),
      `${JSON.stringify(name)} arrives as ${JSON.stringify(got)}`,
    )
    assert.equal(
      got,
      cut(name).trim(),
      `${JSON.stringify(name)} cut to ${JSON.stringify(got)}`,
    )
  }
  const v1 = (name) =>
    `1.${Buffer.from(JSON.stringify({ name, ...randomInstrument() })).toString('base64url')}`
  assert.equal(
    decodeInstrumentLink(v1('🎹'.repeat(60))).name,
    '🎹'.repeat(60),
    'decode refuses 60 characters',
  )
  assert.throws(
    () => decodeInstrumentLink(v1('🎹'.repeat(61))),
    'decode takes 61 characters',
  )
  ok(
    `share link: 300 random instruments × unicode names round trip, ${flips} single-bit flips all refused`,
  )
}

// --- sync stream, decoded as the firmware's PROTOCOL.md describes it, gives the state back ---
const PROTOCOL = {
  paramCc: (cc) => (cc >= 9 && cc <= 62) || (cc >= 73 && cc <= 118),
  // CC 55-58 SSG-EG op 1-4 of scene A/C, 59-62 of scene B/D; value >> 3
  ssgCc: (cc) => cc >= 55 && cc <= 62,
  channelIndex: ['lfo', 'lr', 'al', 'fb', 'ams', 'fms'],
  opIndex: ['ar', 'd1', 'sl', 'd2', 'rr', 'tl', 'mul', 'det', 'rs', 'am'],
  shift: {
    am: 6,
    lr: 5,
    rs: 5,
    ams: 5,
    lfo: 4,
    fb: 4,
    al: 4,
    fms: 4,
    det: 4,
    sl: 3,
    rr: 3,
    mul: 3,
    ar: 2,
    d1: 2,
    d2: 2,
    tl: 0,
  },
  settings: {
    20: 'pm',
    21: 'lb',
    22: 'tr',
    23: 'tu',
    24: 'rc',
    25: 'stp',
    26: 'portamento',
    27: 'vs',
    28: 'pbu',
    29: 'pbd',
    30: 'mmx',
    31: 'mmy',
    32: 'mmz',
    34: 'qz',
    35: 'sp',
  },
  // the settings table: [min, max], and whether a value outside is clamped or refused
  settingRange: {
    pm: [0, 6, 'refused'],
    lb: [0, 127, 'clamped'],
    tr: [16, 112, 'clamped'],
    tu: [32, 96, 'clamped'],
    rc: [0, 16, 'refused'],
    stp: [0, 15, 'clamped'],
    portamento: [0, 127, 'clamped'],
    vs: [0, 127, 'clamped'],
    pbu: [0, 127, 'clamped'],
    pbd: [0, 127, 'clamped'],
    mmx: [0, 2, 'refused'],
    mmy: [0, 2, 'refused'],
    mmz: [0, 2, 'refused'],
    qz: [0, 7, 'clamped'],
    sp: [0, 31, 'clamped'],
  },
}
// the editor offers bend up to two octaves on purpose; the module takes more
const EDITOR_NARROWER = { pbu: 24, pbd: 24 }
function decodeSync(msgs) {
  const m = {
    routing: [],
    scenes: Array.from({ length: 4 }, () => ({
      channels: Array.from({ length: 6 }, () => ({
        operators: [{}, {}, {}, {}],
      })),
    })),
    settings: {},
    sequence: Array.from({ length: 6 }, () => Array(16).fill(0)),
    bindings: [new Set(), new Set(), new Set()],
    crc: [],
  }
  for (const [ch, cc, v] of msgs) {
    assert.ok(
      Number.isInteger(v) && v >= 0 && v <= 127,
      `CC ${ch}/${cc}: data byte ${v}`,
    )
    if (ch <= 11) {
      assert.ok(
        PROTOCOL.paramCc(cc),
        `channel ${ch}: CC ${cc} is not a parameter CC`,
      )
      let index = cc - 9
      const voice = ch % 6
      if (PROTOCOL.ssgCc(cc)) {
        const k = cc - 55
        const scene = (ch >= 6 ? 2 : 0) + (k >= 4 ? 1 : 0)
        m.scenes[scene].channels[voice].operators[k % 4].ssg = v >> 3
        continue
      }
      const scene = (ch >= 6 ? 2 : 0) + (index >= 64 ? 1 : 0)
      index &= 63
      if (index < 6) {
        const k = PROTOCOL.channelIndex[index]
        const x = v >> PROTOCOL.shift[k]
        if (k === 'lfo') m.scenes[scene].lfo = x
        else if (k === 'lr') m.routing[voice] = x
        else m.scenes[scene].channels[voice][k] = x
      } else {
        const k = PROTOCOL.opIndex[(index - 6) % 10]
        m.scenes[scene].channels[voice].operators[Math.floor((index - 6) / 10)][
          k
        ] = v >> PROTOCOL.shift[k]
      }
    } else if (ch === 14) {
      const k = PROTOCOL.settings[cc]
      assert.ok(k, `settings channel: CC ${cc} is no setting`)
      m.settings[k] = v
    } else if (ch === 15) {
      if (cc === 112) for (const s of m.bindings) s.clear()
      else if (cc >= 101 && cc <= 103) {
        if (v >= 64) m.bindings[cc - 101].add(v - 64)
        else m.bindings[cc - 101].delete(v)
      } else if (cc === 111) for (const s of m.sequence) s.fill(0)
      else if (cc === 108) m.sequence[v >> 4][v & 15] = 1
      else if (cc === 115) m.crc[v >> 4] = v & 15
      else assert.fail(`commands channel: CC ${cc} in a sync`)
    } else assert.fail(`sync sends on channel ${ch}`)
  }
  return m
}
{
  // the decoder's own tables come from PROTOCOL.md; the editor's from its sources
  assert.deepEqual(
    Object.fromEntries(
      Object.entries(PROTOCOL.settings).map(([cc, k]) => [k, Number(cc)]),
    ),
    Object.fromEntries(
      Object.entries(SETTING_PARAM_MIDI_CC).map(([key, cc]) => [
        SettingParamEnum[key],
        cc,
      ]),
    ),
    'settings CCs: editor and PROTOCOL.md disagree',
  )
  assert.equal(MidiCommands.SEND_CRC32_CHUNK, 115)
  const ROUNDS = 300
  let fields = 0
  for (let n = 0; n < ROUNDS; n++) {
    const st = randomState()
    const got = decodeSync(buildSyncMessages(st))
    const p = st.patches[st.pid]
    const same = (x, want, where) => {
      fields++
      assert.equal(
        x,
        want,
        `${where}: state holds ${want}, the module reads ${x}`,
      )
    }
    for (const [v, r] of p.routing.entries())
      same(got.routing[v], r, `voice ${v} lr`)
    p.scenes.forEach((sc, s) => {
      same(got.scenes[s].lfo, sc.lfo, `scene ${s} lfo`)
      sc.channels.forEach((c, v) => {
        for (const k of CHANNEL_PARAMS)
          same(got.scenes[s].channels[v][k], c[k], `scene ${s} voice ${v} ${k}`)
        c.operators.forEach((o, i) => {
          for (const k of OPERATOR_PARAMS)
            same(
              got.scenes[s].channels[v].operators[i][k],
              o[k],
              `scene ${s} voice ${v} op ${i} ${k}`,
            )
        })
      })
    })
    for (const k of SETTINGS) same(got.settings[k], st.settings[k], k)
    for (const [v, row] of st.settings.sequence.entries())
      for (const [j, x] of row.entries())
        same(got.sequence[v][j], x ? 1 : 0, `sequence ${v}/${j}`)
    for (const [axis, b] of st.bindings.entries())
      same(
        [...got.bindings[axis]].sort().join(),
        [...b].sort().join(),
        `axis ${axis} bindings`,
      )
    same(got.crc.length, 8, 'CRC nibbles')
    same(
      got.crc.reduce((acc, x, i) => acc + x * 16 ** i, 0),
      calculate_crc32(st),
      'CRC',
    )
  }
  ok(
    `sync: ${ROUNDS} random states decoded per PROTOCOL.md give back all ${fields} fields and the CRC`,
  )
}

// --- settings: the editor's range is the module's; a saved value outside lands where the module puts it ---
{
  assert.deepEqual(
    Object.keys(PROTOCOL.settingRange).sort(),
    [...SETTINGS].sort(),
    'PROTOCOL.md table vs editor settings',
  )
  for (const k of SETTINGS) {
    const [min, max] = PROTOCOL.settingRange[k]
    const meta = getParamMeta(k)
    assert.deepEqual(
      [meta.min, meta.max],
      [min, EDITOR_NARROWER[k] ?? max],
      `${k}: editor offers ${meta.min}..${meta.max}, the module takes ${min}..${max}`,
    )
    const options = getParamOptions(k)
      .map((o) => o.value)
      .sort((x, y) => x - y)
    if (options.length && k !== 'rc')
      assert.deepEqual(
        options,
        Array.from({ length: max - min + 1 }, (_, i) => min + i),
        `${k}: the menu is not ${min}..${max}`,
      )
  }
  const defaults = {
    ...Object.fromEntries(
      SETTINGS.map((k) => [k, PROTOCOL.settingRange[k][0]]),
    ),
    sequence: Array.from({ length: 6 }, () => Array(16).fill(0)),
  }
  let restored = 0
  for (let n = 0; n < 300; n++) {
    const st = randomState()
    const saved = structuredClone(st)
    for (const k of SETTINGS) if (rnd() < 0.5) saved.settings[k] = int(256)
    const r = restoreState(saved, factory, { settings: defaults })
    assert.ok(r.ok, r.reason)
    for (const k of SETTINGS) {
      const [min, max, how] = PROTOCOL.settingRange[k]
      const v = saved.settings[k]
      const inside = v >= min && v <= max
      const module = inside
        ? v
        : how === 'refused'
          ? defaults[k]
          : Math.min(max, Math.max(min, v))
      const narrowed = Math.min(module, EDITOR_NARROWER[k] ?? module)
      // a reserved receive channel is never restored: the module reads CCs there as settings and commands
      const want =
        k === 'rc' && RESERVED_RECEIVE_CHANNELS.includes(narrowed)
          ? defaults[k]
          : narrowed
      assert.equal(
        r.state.settings[k],
        want,
        `${k} saved as ${v}: restored ${r.state.settings[k]}, the module holds ${module}`,
      )
      if (!inside) restored++
    }
    // every value that changed is named, and nothing else
    assert.deepEqual(
      r.adjusted.sort(),
      SETTINGS.filter((k) => r.state.settings[k] !== saved.settings[k])
        .map((k) => `${k} ${saved.settings[k]}→${r.state.settings[k]}`)
        .sort(),
      'the restore names each setting it changed',
    )
  }
  ok(
    `settings: every range matches PROTOCOL.md, menus list exactly the values the module takes, ${restored} out-of-range saved values land where the module puts them`,
  )
}

// --- CRC: every field reaches it; edits commute; edit then revert restores it ---
{
  const p = (s) => s.patches[s.pid]
  let changes = 0
  for (let n = 0; n < 30; n++) {
    const st = randomState()
    const base = calculate_crc32(st)
    const every = (where, param, get, set) => {
      const { min, max } = getParamMeta(param)
      const was = get(st)
      for (let x = min; x <= max; x++) {
        if (x === was) continue
        set(st, x)
        assert.notEqual(
          calculate_crc32(st),
          base,
          `${where} ${was} → ${x} leaves the CRC unchanged`,
        )
        changes++
      }
      set(st, was)
      assert.equal(
        calculate_crc32(st),
        base,
        `${where}: reverting to ${was} does not restore the CRC`,
      )
    }
    for (let s = 0; s < 4; s++) {
      const sc = (z) => p(z).scenes[s]
      every(
        `scene ${s} lfo`,
        'lfo',
        (z) => sc(z).lfo,
        (z, x) => {
          sc(z).lfo = x
        },
      )
      const v = int(6)
      for (const k of CHANNEL_PARAMS)
        every(
          `scene ${s} voice ${v} ${k}`,
          k,
          (z) => sc(z).channels[v][k],
          (z, x) => {
            sc(z).channels[v][k] = x
          },
        )
      for (let o = 0; o < 4; o++)
        for (const k of OPERATOR_PARAMS)
          every(
            `scene ${s} voice ${v} op ${o} ${k}`,
            k,
            (z) => sc(z).channels[v].operators[o][k],
            (z, x) => {
              sc(z).channels[v].operators[o][k] = x
            },
          )
    }
    for (let v = 0; v < 6; v++)
      every(
        `voice ${v} lr`,
        'lr',
        (z) => p(z).routing[v],
        (z, x) => {
          p(z).routing[v] = x
        },
      )
    for (const k of SETTINGS)
      every(
        k,
        k,
        (z) => z.settings[k],
        (z, x) => {
          z.settings[k] = x
        },
      )
    for (let v = 0; v < 6; v++)
      for (let j = 0; j < 16; j++) {
        st.settings.sequence[v][j] ^= 1
        assert.notEqual(
          calculate_crc32(st),
          base,
          `sequence ${v}/${j} toggled, CRC unchanged`,
        )
        st.settings.sequence[v][j] ^= 1
        changes++
      }
    for (const b of BINDABLE) {
      const axis = st.bindings.findIndex((list) => list.includes(b))
      const other = st.bindings[(axis + 1) % 3]
      other.push(b)
      if (axis >= 0) st.bindings[axis].splice(st.bindings[axis].indexOf(b), 1)
      assert.notEqual(
        calculate_crc32(st),
        base,
        `binding ${b} moved, CRC unchanged`,
      )
      other.pop()
      if (axis >= 0) st.bindings[axis].push(b)
      changes++
    }
    for (const list of st.bindings)
      for (const b of [...list]) {
        list.splice(list.indexOf(b), 1)
        assert.notEqual(
          calculate_crc32(st),
          base,
          `binding ${b} removed, CRC unchanged`,
        )
        list.unshift(b)
        changes++
      }
    for (const list of st.bindings) list.reverse()
    assert.equal(calculate_crc32(st), base, 'all edits reverted, CRC differs')
    // edits to distinct fields, applied in two orders: same CRC
    const edits = new Map()
    while (edits.size < 40) {
      const at = [
        int(4),
        int(6),
        int(4),
        OPERATOR_PARAMS[int(OPERATOR_PARAMS.length)],
      ]
      const [s, v, o, k] = at
      const x = value(k)
      edits.set(at.join(), (z) => {
        p(z).scenes[s].channels[v].operators[o][k] = x
      })
    }
    const x1 = structuredClone(st)
    const x2 = structuredClone(st)
    for (const e of edits.values()) e(x1)
    for (const e of [...edits.values()].reverse()) e(x2)
    assert.equal(
      calculate_crc32(x1),
      calculate_crc32(x2),
      'edits applied in reverse order give another CRC',
    )
  }
  ok(
    `CRC: ${changes} single-field changes over 30 random states each change it, and reverting restores it`,
  )
}

// --- backup and patch file: export → import keeps the state and the module CRC ---
{
  const settingsDefaults = {
    ...Object.fromEntries(SETTINGS.map((k) => [k, getParamMeta(k).min])),
    sequence: Array.from({ length: 6 }, () => Array(16).fill(0)),
  }
  for (let n = 0; n < 200; n++) {
    const st = randomState()
    const r = restoreState(JSON.parse(JSON.stringify(st)), factory, {
      settings: settingsDefaults,
    })
    assert.ok(r.ok, `backup refused: ${r.reason}`)
    assert.deepEqual(r.state, st, 'backup → restore changes the state')
    for (const pid of Object.keys(st.patches))
      assert.equal(
        calculate_crc32({ ...r.state, pid }),
        calculate_crc32({ ...st, pid }),
        `patch ${pid}: CRC changes through a backup`,
      )
  }
  let added = 0
  for (let n = 0; n < 200; n++) {
    const from = randomState()
    const into = randomState('v')
    const text = JSON.stringify(encodePatchFile(from.patches.p0, from.library))
    const before = Object.values(into.patches).map((q) => q.name)
    // context.tsx importPatchFile, on plain objects
    const importOnce = () => {
      const read = readPatchFile(text, init)
      assert.ok(read.ok, read.reason)
      const names = []
      const patch = placeOrigins(
        read.file,
        (id) => id in into.library,
        (name, inst) => {
          const place = placeInLibrary(Object.values(into.library), name, inst)
          if ('reuse' in place) return place.reuse
          const id = `new${Object.keys(into.library).length}`
          into.library[id] = {
            id,
            name: place.name,
            system: false,
            instrument: structuredClone(inst),
          }
          names.push(place.name)
          return id
        },
      )
      const id = `imported${Object.keys(into.patches).length}`
      const taken = Object.values(into.patches).map((q) => q.name)
      into.patches[id] = { ...patch, id, name: freeName(taken, patch.name) }
      into.pid = id
      return names
    }
    added += importOnce().length
    // each cell still points at the library sound it came from
    from.patches.p0.scenes.forEach((sc, s) => {
      for (const [v, c] of sc.channels.entries()) {
        const landed =
          into.library[into.patches[into.pid].scenes[s].channels[v].origin]
        assert.ok(
          sameInstrument(landed.instrument, from.library[c.origin].instrument),
          `scene ${s} voice ${v}: came from ${from.library[c.origin].name}, lands on ${landed.name}`,
        )
      }
    })
    assert.equal(
      calculate_crc32({
        ...into,
        bindings: from.bindings,
        settings: from.settings,
      }),
      calculate_crc32(from),
      'an imported patch sends the module another state',
    )
    assert.deepEqual(
      importOnce(),
      [],
      'the second import of a patch file adds sounds again',
    )
    const imported = Object.values(into.patches)
      .slice(-2)
      .map((q) => q.name)
    assert.ok(
      imported[0] !== imported[1] && imported.every((x) => !before.includes(x)),
      `imported patches named ${imported} next to ${before}`,
    )
  }
  ok(
    `backup: 200 random states restore exactly; patch file: 200 imports keep the CRC, a second import adds nothing (${added} sounds added once)`,
  )
}

// --- names: a free name or a copy's name is never taken ---
{
  const suffixed = () =>
    NAMES[int(NAMES.length)] + (rnd() < 0.4 ? ` (${int(12)})` : '')
  for (let n = 0; n < 20000; n++) {
    const taken = Array.from({ length: int(10) }, suffixed)
    const name = suffixed()
    for (const [fn, got] of [
      ['freeName', freeName(taken, name)],
      ['copyName', copyName(taken, name)],
    ])
      assert.ok(
        !taken.includes(got),
        `${fn}(${JSON.stringify(taken)}, ${name}) = taken ${got}`,
      )
  }
  ok(
    'names: 20000 random libraries, freeName and copyName never return a taken name',
  )
}

// --- emulator: relations the chip guarantees, through the editor's register writes ---
{
  const wasm = (
    await WebAssembly.instantiate(
      readFileSync(new URL('../src/audio/opn2.wasm', import.meta.url)),
    )
  ).instance.exports
  const chip = Y.makeChip(wasm)
  const SINE = {
    ar: 31,
    d1: 0,
    sl: 0,
    d2: 0,
    rr: 15,
    tl: 0,
    mul: 1,
    det: 3,
    rs: 0,
    am: 0,
  }
  const OFF = { ...SINE, tl: 127 }
  const render = (inst, note = 57, ch = 0, seconds = 0.4) => {
    const { fnum, block } = Y.ymPitch(Y.midiToHz(note))
    return Y.renderSound(
      chip,
      {
        writes: [
          ...Y.channelWrites(inst, ch),
          ...Y.pitchWrites(ch, fnum, block),
          Y.keyWrite(ch, true),
        ],
      },
      seconds,
    )
  }
  const solo = (op, al = 7) => ({
    al,
    fb: 0,
    ams: 0,
    fms: 0,
    operators: [op, OFF, OFF, OFF],
  })
  const identical = (x, y) =>
    x.length === y.length && x.every((v, i) => v === y[i])
  // rising zero crossings, interpolated, after the attack
  const hz = (x) => {
    let first = -1
    let last = -1
    let count = 0
    for (let i = Math.round(0.05 * Y.YM_SAMPLE_RATE); i < x.length; i++)
      if (x[i - 1] <= 0 && x[i] > 0) {
        const t = i - 1 - x[i - 1] / (x[i] - x[i - 1])
        if (first < 0) first = t
        last = t
        count++
      }
    return ((count - 1) * Y.YM_SAMPLE_RATE) / (last - first)
  }

  for (const mul of [1, 2, 3, 4, 5, 6, 7]) {
    const ratio =
      hz(render(solo({ ...SINE, mul: mul * 2 }))) /
      hz(render(solo({ ...SINE, mul })))
    assert.ok(
      Math.abs(ratio - 2) < 1e-3,
      `MUL ${mul} → ${mul * 2}: pitch × ${ratio}, not 2`,
    )
  }
  const half = hz(render(solo({ ...SINE, mul: 0 }))) / hz(render(solo(SINE)))
  assert.ok(
    Math.abs(half - 0.5) < 1e-3,
    `MUL 0 plays × ${half} of MUL 1, not ½`,
  )

  const detHz = [0, 1, 2, 3, 4, 5, 6].map((det) =>
    hz(render(solo({ ...SINE, det }), 81)),
  )
  for (let d = 1; d < 7; d++)
    assert.ok(
      detHz[d] > detHz[d - 1],
      `detune ${d - 1} → ${d} does not raise the pitch: ${detHz.map((f) => f.toFixed(3))}`,
    )
  for (let al = 0; al < 8; al++) {
    const ops = [0, 1, 2, 3].map((i) => ({
      ...SINE,
      tl: 10 * i,
      mul: 1 + i,
      rs: i,
      det: i === 2 ? 3 : 7,
    }))
    const as3 = ops.map((o) => ({ ...o, det: 3 }))
    const inst = { al, fb: al, ams: 0, fms: 0 }
    assert.ok(
      identical(
        render({ ...inst, operators: ops }, 50 + al),
        render({ ...inst, operators: as3 }, 50 + al),
      ),
      `al ${al}: detune 7 and 3 render differently`,
    )
  }

  // editor index → slot: 0=S1 1=S3 2=S2 3=S4. Swapping two carriers fed alike renders the same samples;
  // S1 comes out one sample later than the rest (the chip's pipeline), so swaps with S1 are not symmetric
  const SYMMETRIC = [
    [7, [0, 2, 1, 3], 'S2↔S3'],
    [7, [0, 1, 3, 2], 'S2↔S4'],
    [7, [0, 3, 2, 1], 'S3↔S4'],
    [6, [0, 3, 2, 1], 'S3↔S4'],
    [5, [0, 1, 3, 2], 'S2↔S4'],
  ]
  // a modulator for a carrier: must change the sound, or the swap test above proves nothing
  const ASYMMETRIC = [
    [6, [0, 1, 3, 2], 'S2↔S4'],
    [4, [0, 2, 1, 3], 'S2↔S3'],
  ]
  const differentOps = (n) =>
    [0, 1, 2, 3].map((i) => ({
      ...SINE,
      tl: 8 + ((n * 7 + i * 13) % 30),
      mul: 1 + ((n + i * 3) % 15),
      det: (n + i) % 7,
      ar: 20 + ((n + i) % 12),
      d1: (n * i) % 20,
      sl: (n + i) % 16,
      rs: i % 4,
    }))
  for (const [al, perm, what] of [...SYMMETRIC, ...ASYMMETRIC]) {
    const symmetric = SYMMETRIC.some((c) => c[1] === perm && c[0] === al)
    for (let n = 0; n < 4; n++) {
      const ops = differentOps(n)
      const x = render({ al, fb: 0, ams: 0, fms: 0, operators: ops }, 48 + n)
      const y = render(
        { al, fb: 0, ams: 0, fms: 0, operators: perm.map((i) => ops[i]) },
        48 + n,
      )
      assert.equal(
        identical(x, y),
        symmetric,
        `al ${al}, ${what}: swapping ${symmetric ? 'changes' : 'does not change'} the sound`,
      )
    }
  }
  const s1 = render(solo(SINE))
  const s3 = render({
    al: 7,
    fb: 0,
    ams: 0,
    fms: 0,
    operators: [OFF, SINE, OFF, OFF],
  })
  assert.ok(
    identical(s1.subarray(1), s3.subarray(0, s3.length - 1)),
    'S1 alone is not S3 alone one sample later',
  )

  // the same sound on any of the six channels: channels 0/2/4 sample for sample, 1/3/5 as loud
  const inst = {
    al: 4,
    fb: 5,
    ams: 0,
    fms: 0,
    operators: [
      { ...SINE, tl: 20, mul: 3 },
      { ...SINE, tl: 5 },
      { ...SINE, tl: 30, mul: 2 },
      { ...SINE, tl: 5 },
    ],
  }
  const rms = (x) => Math.sqrt(x.reduce((acc, v) => acc + v * v, 0) / x.length)
  const ref = render(inst, 60, 0)
  for (let ch = 1; ch < 6; ch++) {
    const x = render(inst, 60, ch)
    if (ch % 2 === 0)
      assert.ok(
        identical(x, ref),
        `channel ${ch} renders another sound than channel 0`,
      )
    const dB = 20 * Math.log10(rms(x) / rms(ref))
    assert.ok(
      Math.abs(dB) < 0.01,
      `channel ${ch} is ${dB.toFixed(3)} dB off channel 0`,
    )
  }
  ok(
    'emulator: MUL ×2 doubles the pitch, detune 0..6 rises, 7 ≡ 3 in every algorithm, symmetric carriers swap without a trace, any channel plays the same sound',
  )
}
