/*
 * Tests for the instrument share link (src/utils/shareLink.ts): every factory
 * instrument survives the round trip byte for byte, and every malformed link
 * is rejected whole, never half-loaded.
 */
import assert from 'node:assert/strict'
import { ChannelParamEnum, OperatorParamEnum } from '../src/enums.ts'
import { crc32_push } from '../src/utils/checksum.ts'
import { getParamMeta } from '../src/utils/paramsHelpers.ts'
import { originPlacer, placeOrigins } from '../src/utils/patchFile.ts'
import { isPatchShape } from '../src/utils/persist.ts'
import { sameInstrument } from '../src/utils/sameInstrument.ts'
import {
  crc8,
  decodeInstrumentLink,
  decodePatchLink,
  decodeSceneLink,
  encodeInstrumentLink,
  encodePatchLink,
  encodeSceneLink,
  instrumentLinkFromUrl,
  instrumentLinkUrl,
  LAYOUT_V2,
  LAYOUT_V3,
  PATCH_LAYOUT_V1,
  PATCH_MAX_SOUNDS,
  PATCH_PARAM,
  parseInstrumentLink,
  patchLinkFromUrl,
  patchLinkUrl,
  placeInLibrary,
  SCENE_MAX_SOUNDS,
  SCENE_PARAM,
  SHARE_PARAM,
  sceneLinkFromUrl,
  sceneLinkUrl,
} from '../src/utils/shareLink.ts'
import { FACTORY_SOUNDS } from './factory-bank.mjs'

let passed = 0
const ok = (name) => {
  passed++
  console.log(`ok - ${name}`)
}
const factory = FACTORY_SOUNDS
const split = ({ name, ...inst }) => ({ name, inst })
const b64url = (s) => Buffer.from(s, 'utf8').toString('base64url')

{
  assert.equal(
    factory.length,
    70,
    'the factory bank changed size: update this test on purpose',
  )
  for (const entry of factory) {
    const { name, inst } = split(entry)
    const token = encodeInstrumentLink(name, inst)
    assert.match(
      token,
      /^2\.[A-Za-z0-9_-]+$/,
      `${name}: token is not version 2 base64url`,
    )
    const want = 2 + Math.ceil(((22 + Buffer.byteLength(name) + 1) * 4) / 3)
    assert.equal(
      token.length,
      want,
      `${name}: token is ${token.length} chars, expected ${want}`,
    )
    assert.deepEqual(
      decodeInstrumentLink(token),
      { name, instrument: inst },
      `${name}: round trip differs`,
    )
  }
  ok(`all ${factory.length} factory instruments survive the round trip`)
}

{
  const { name, inst } = split(factory[1])
  const url = `https://editor.example/?${SHARE_PARAM}=${encodeInstrumentLink(name, inst)}#monitor`
  assert.deepEqual(instrumentLinkFromUrl(url), { name, instrument: inst })
  assert.equal(
    instrumentLinkFromUrl('https://editor.example/'),
    null,
    'a plain URL is not a link',
  )
  assert.equal(instrumentLinkFromUrl('https://editor.example/?other=1'), null)
  ok('reads the instrument from a full URL, null when there is none')
}

{
  const { name, inst } = split(factory[1])
  const good = { name, ...inst }
  const tok = (obj) => `1.${b64url(JSON.stringify(obj))}`
  const opOver = (k, v) => ({
    ...good,
    operators: good.operators.map((o, i) => (i === 2 ? { ...o, [k]: v } : o)),
  })
  const { al: _al, ...noAl } = good
  const bad = {
    empty: '',
    'no version': b64url('{}'),
    'unknown version': `9.${b64url(JSON.stringify(good))}`,
    'not base64url': '1.@@@',
    'not JSON': `1.${b64url('not json')}`,
    'JSON array': tok([1, 2, 3]),
    'missing channel param': tok(noAl),
    'channel param out of range': tok({ ...good, al: 8 }),
    'negative value': tok({ ...good, fb: -1 }),
    'fractional value': tok({ ...good, fb: 1.5 }),
    'string value': tok({ ...good, fb: '3' }),
    'three operators': tok({ ...good, operators: good.operators.slice(0, 3) }),
    'operator param out of range': tok(opOver('tl', 128)),
    'operator param missing': tok({
      ...good,
      operators: good.operators.map(({ ar, ...o }) => o),
    }),
    'unknown field': tok({ ...good, extra: 1 }),
    'unknown operator field': tok(opOver('xx', 1)),
    'empty name': tok({ ...good, name: '   ' }),
    'name too long': tok({ ...good, name: 'x'.repeat(61) }),
    'name not a string': tok({ ...good, name: 7 }),
  }
  for (const [what, token] of Object.entries(bad))
    assert.throws(
      () => decodeInstrumentLink(token),
      Error,
      `accepted a link with ${what}`,
    )
  ok(`rejects ${Object.keys(bad).length} kinds of malformed link`)
}

{
  const { inst } = split(factory[0])
  const token = encodeInstrumentLink('  Mi bajo  ', inst)
  assert.equal(decodeInstrumentLink(token).name, 'Mi bajo', 'name is trimmed')
  assert.throws(
    () => encodeInstrumentLink('', inst),
    Error,
    'encoding an unnamed instrument',
  )
  assert.throws(
    () => encodeInstrumentLink('x', { ...inst, al: 9 }),
    Error,
    'encoding an out-of-range instrument',
  )
  ok('encode validates too: a link it writes always decodes')
}

{
  const { inst } = split(factory[0])
  const saved = {
    ...inst,
    origin: 'sys_harp',
    operators: inst.operators.map((op) => ({ ...op, extra: 1 })),
  }
  const back = decodeInstrumentLink(encodeInstrumentLink('Saved', saved))
  assert.deepEqual(
    back.instrument,
    decodeInstrumentLink(encodeInstrumentLink('Saved', inst)).instrument,
    'a saved library entry (with origin) links like its sound',
  )
  const long = 'L'.repeat(80)
  assert.equal(
    decodeInstrumentLink(encodeInstrumentLink(long, inst)).name,
    long.slice(0, 60),
    'a long name is cut to the link limit',
  )
  ok(
    'encode links a library entry as saved: extra fields dropped, long name cut to 60',
  )
}

{
  const lib = factory
    .slice(0, 3)
    .map((e, i) => ({ id: `id${i}`, ...split(e), instrument: split(e).inst }))
  const { name, inst } = split(factory[1])
  assert.deepEqual(
    placeInLibrary(lib, 'Otro nombre', inst),
    { name: 'Otro nombre' },
    'the same sound under another name is its own entry',
  )
  assert.deepEqual(
    placeInLibrary(lib, name, inst),
    { reuse: 'id1' },
    'the same name and sound is reused',
  )
  const changed = { ...inst, fb: (inst.fb + 1) % 8 }
  assert.deepEqual(
    placeInLibrary(lib, name, changed),
    { name: `${name} (2)` },
    'taken name gets (2)',
  )
  const lib2 = [
    ...lib,
    { id: 'x', name: `${name} (2)`, instrument: { ...inst, fb: 99 } },
  ]
  assert.deepEqual(
    placeInLibrary(lib2, name, changed),
    { name: `${name} (3)` },
    'and (3) after that',
  )
  assert.deepEqual(placeInLibrary(lib, 'Nuevo', changed), { name: 'Nuevo' })
  const lib3 = [...lib, { id: 'c', name: `${name} (2)`, instrument: changed }]
  assert.deepEqual(
    placeInLibrary(lib3, name, changed),
    { reuse: 'c' },
    'an entry placed on a clash, " (2)", is reused by the second import',
  )
  assert.deepEqual(
    placeInLibrary(
      [{ id: 'b', name: `${name}s`, instrument: inst }],
      name,
      inst,
    ),
    { name },
    'a longer name is another name',
  )
  ok(
    'places a shared instrument: reuse same name and sound, number taken names',
  )
}

{
  const flat = (list) => list.map(([k, w]) => [k, w])
  for (const [name, L, missing] of [
    ['LAYOUT_V2', LAYOUT_V2, ['ssg']],
    ['LAYOUT_V3', LAYOUT_V3, []],
  ])
    for (const [part, keys] of [
      ['channel', Object.values(ChannelParamEnum)],
      ['operator', Object.values(OperatorParamEnum)],
    ]) {
      const layout = flat(L[part])
      assert.deepEqual(
        layout.map(([k]) => k).sort(),
        keys.filter((k) => !missing.includes(k)).sort(),
        `${name}.${part} must list every ${part} parameter once, but ${missing}`,
      )
      for (const [k, w] of layout)
        assert.equal(
          w,
          getParamMeta(k).bits,
          `${name} ${k} is ${w} bits, the editor uses ${getParamMeta(k).bits}`,
        )
    }
  assert.deepEqual(
    LAYOUT_V3.operator.slice(0, LAYOUT_V2.operator.length),
    LAYOUT_V2.operator,
    'v3 is v2 with SSG-EG appended',
  )
  ok(
    'the frozen v2 layout covers every parameter but SSG-EG, v3 every one, at its editor bit width',
  )
}

{
  // a v1 link handed out before v2 existed: must keep opening
  const v1 =
    '1.eyJuYW1lIjoiRFggUGlhbm8gYnJpbGxhbnRlIiwiYWwiOjEsImZiIjowLCJhbXMiOjAsImZtcyI6MCwib3BlcmF0b3JzIjpbeyJhciI6MzEsImQxIjo5LCJzbCI6MTUsImQyIjowLCJyciI6NSwidGwiOjUyLCJtdWwiOjksImRldCI6NiwicnMiOjIsImFtIjowfSx7ImFyIjozMSwiZDEiOjcsInNsIjoxNSwiZDIiOjAsInJyIjo1LCJ0bCI6MjgsIm11bCI6MCwiZGV0IjozLCJycyI6MiwiYW0iOjB9LHsiYXIiOjMxLCJkMSI6OSwic2wiOjE1LCJkMiI6MCwicnIiOjUsInRsIjo2MCwibXVsIjo5LCJkZXQiOjAsInJzIjoyLCJhbSI6MH0seyJhciI6MzEsImQxIjozLCJzbCI6MTUsImQyIjowLCJyciI6NSwidGwiOjEwLCJtdWwiOjAsImRldCI6MywicnMiOjIsImFtIjowfV19'
  const got = decodeInstrumentLink(v1)
  assert.equal(got.name, 'DX Piano brillante')
  assert.equal(got.instrument.operators[0].tl, 52)
  const again = decodeInstrumentLink(
    encodeInstrumentLink(got.name, got.instrument),
  )
  assert.deepEqual(
    again,
    got,
    'a v1 instrument re-shared as v2 is the same instrument',
  )
  ok('a v1 link still opens, and re-shares as v2 unchanged')
}

{
  const { name, inst } = split(factory[17])
  const token = encodeInstrumentLink(name, inst)
  const bytes = Buffer.from(token.slice(2), 'base64url')
  let flips = 0
  for (let i = 0; i < bytes.length * 8; i++) {
    const b = Buffer.from(bytes)
    b[i >> 3] ^= 0x80 >> (i & 7)
    assert.throws(
      () => decodeInstrumentLink(`2.${b.toString('base64url')}`),
      Error,
      `bit ${i} flipped was accepted`,
    )
    flips++
  }
  for (let n = 0; n < bytes.length; n++)
    assert.throws(
      () =>
        decodeInstrumentLink(`2.${bytes.subarray(0, n).toString('base64url')}`),
      Error,
      `cut at ${n} bytes was accepted`,
    )
  for (let n = 1; n < token.length - 2; n++)
    assert.throws(
      () => decodeInstrumentLink(token.slice(0, token.length - n)),
      Error,
      `token missing its last ${n} chars was accepted`,
    )
  ok(
    `every one of ${flips} single-bit flips and every truncation of a real link is rejected`,
  )
}

// a cut mid-character leaves low bits the encoder never writes; v2 has no length, so a cut on a
// whole byte is caught only by its CRC-8 (1 in 256 gets through): counted here, not hidden
{
  const B64 = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_'
  let stray = 0
  let tried = 0
  let opened = 0
  for (const e of FACTORY_SOUNDS)
    for (const suffix of ['', ' Bass', ' Lead 2', ' — warm pad (edited)']) {
      const { name, inst } = split(e)
      const token = encodeInstrumentLink(name + suffix, inst)
      const body = token.slice(2)
      if (body.length % 4 !== 0) {
        const last = B64.indexOf(body.at(-1))
        const spare = body.length % 4 === 2 ? 0b1111 : 0b11
        for (let bits = 1; bits <= spare; bits++) {
          const odd = `2.${body.slice(0, -1)}${B64[last | bits]}`
          assert.throws(
            () => decodeInstrumentLink(odd),
            /damaged/,
            `${odd}: stray low bits in the last character were accepted`,
          )
          stray++
        }
      }
      for (let k = 1; k <= 40 && k < body.length; k++) {
        tried++
        try {
          decodeInstrumentLink(token.slice(0, -k))
          opened++
        } catch {}
      }
    }
  assert.ok(stray > 100, `${stray} stray-bit tokens tried`)
  assert.ok(
    opened / tried < 1 / 256,
    `${opened} of ${tried} cut links opened: more than the CRC-8 alone lets through`,
  )
  ok(
    `${stray} tokens with stray low bits refused; ${opened} of ${tried} cut links still open (v2 has no length field)`,
  )
}

{
  // fuzz: random links must either throw an Error or decode to a valid instrument
  let seed = 12345
  const rnd = () => {
    seed = (seed * 1103515245 + 12345) >>> 0
    return (seed >>> 8) & 0xff
  }
  let decoded = 0
  for (let n = 0; n < 20000; n++) {
    const len = rnd() % 64
    const bytes = Buffer.from(Array.from({ length: len }, rnd))
    let res
    try {
      res = decodeInstrumentLink(`2.${bytes.toString('base64url')}`)
    } catch (e) {
      assert.ok(
        e instanceof Error,
        'a bad link threw something that is not an Error',
      )
      continue
    }
    decoded++
    assert.deepEqual(
      decodeInstrumentLink(encodeInstrumentLink(res.name, res.instrument)),
      res,
      'a decoded random link does not round-trip',
    )
  }
  ok(
    `20000 random v2 links: every one rejected or valid (${decoded} decoded by chance, all valid)`,
  )
}

{
  // random valid instruments and names: every one survives the round trip
  let seed = 777
  const rnd = (n) => {
    seed = (seed * 1103515245 + 12345) >>> 0
    return (seed >>> 8) % n
  }
  const names = [
    'a',
    'Ñandú bajo',
    'Piano ✨',
    '🎹🎛️',
    'x'.repeat(60),
    'Órgano C',
    'two  spaces inside',
  ]
  for (let n = 0; n < 5000; n++) {
    const inst = Object.fromEntries(
      Object.values(ChannelParamEnum).map((k) => [
        k,
        rnd(getParamMeta(k).max + 1),
      ]),
    )
    inst.operators = [0, 1, 2, 3].map(() =>
      Object.fromEntries(
        Object.values(OperatorParamEnum).map((k) => [
          k,
          rnd(getParamMeta(k).max + 1),
        ]),
      ),
    )
    const name = names[rnd(names.length)]
    const back = decodeInstrumentLink(encodeInstrumentLink(name, inst))
    assert.deepEqual(
      back,
      { name: name.trim(), instrument: inst },
      `random instrument ${n} changed`,
    )
  }
  ok('5000 random instruments with unicode names survive the round trip')
}

{
  // frozen: a v2 link shared today must open the same sound forever
  const GOLDEN = '2.IB9PgV5Onz-BTgOfT4FeSJ8fgUUDgERYIFBpYW5vIDAxrg'
  const { name, ...instrument } = {
    name: 'DX Piano 01',
    fms: 0,
    fb: 0,
    al: 1,
    ams: 0,
    operators: [
      {
        mul: 9,
        tl: 60,
        ar: 31,
        d1: 9,
        sl: 15,
        rr: 5,
        am: 0,
        rs: 2,
        det: 6,
        d2: 0,
        ssg: 0,
      },
      {
        mul: 0,
        tl: 28,
        ar: 31,
        d1: 7,
        sl: 15,
        rr: 5,
        am: 0,
        rs: 2,
        det: 3,
        d2: 0,
        ssg: 0,
      },
      {
        mul: 9,
        tl: 60,
        ar: 31,
        d1: 9,
        sl: 15,
        rr: 5,
        am: 0,
        rs: 2,
        det: 0,
        d2: 0,
        ssg: 0,
      },
      {
        mul: 0,
        tl: 10,
        ar: 31,
        d1: 3,
        sl: 15,
        rr: 5,
        am: 0,
        rs: 2,
        det: 3,
        d2: 0,
        ssg: 0,
      },
    ],
  }
  assert.deepEqual(
    decodeInstrumentLink(GOLDEN),
    { name, instrument },
    'the golden v2 link no longer decodes to DX Piano 01',
  )
  assert.equal(
    encodeInstrumentLink(name, instrument),
    GOLDEN,
    'DX Piano 01 no longer encodes to the golden v2 link',
  )
  ok('the golden v2 link decodes and encodes byte for byte')

  // frozen: v3 is written only when an operator uses SSG-EG
  const GOLDEN_V3 = '3.IB9PgV5Ok_P4FOA4H0-BXkid8fgUUDgARFggUGlhbm8gU1NHcA'
  const ssg = structuredClone(instrument)
  ssg.operators[0].ssg = 9
  ssg.operators[2].ssg = 14
  assert.deepEqual(
    decodeInstrumentLink(GOLDEN_V3),
    { name: 'DX Piano SSG', instrument: ssg },
    'the golden v3 link no longer decodes to DX Piano with SSG-EG on operators 1 and 3',
  )
  assert.equal(
    encodeInstrumentLink('DX Piano SSG', ssg),
    GOLDEN_V3,
    'DX Piano with SSG-EG no longer encodes to the golden v3 link',
  )
  assert.ok(
    encodeInstrumentLink(name, instrument).startsWith('2.'),
    'an instrument without SSG-EG must stay a v2 link, which older editors open',
  )
  const v3Body = Buffer.from(GOLDEN_V3.slice(2), 'base64url')
  v3Body[23] |= 0x01
  v3Body[v3Body.length - 1] = crc8(v3Body.subarray(0, v3Body.length - 1))
  assert.throws(
    () => decodeInstrumentLink(`3.${v3Body.toString('base64url')}`),
    Error,
    'a v3 padding bit set was accepted',
  )
  ok('the golden v3 link decodes and encodes byte for byte; no SSG-EG stays v2')

  // structurally wrong payloads that still carry a correct CRC
  const body = Buffer.from(GOLDEN.slice(2), 'base64url')
  const resign = (b) => {
    b[b.length - 1] = crc8(b.subarray(0, b.length - 1))
    return `2.${b.toString('base64url')}`
  }
  const padded = Buffer.from(body)
  padded[21] |= 0x01
  assert.throws(
    () => decodeInstrumentLink(resign(padded)),
    Error,
    'padding bit set was accepted',
  )
  const badUtf8 = Buffer.concat([
    body.subarray(0, 22),
    Buffer.from([0xff, 0xfe]),
    Buffer.from([0]),
  ])
  assert.throws(
    () => decodeInstrumentLink(resign(badUtf8)),
    Error,
    'invalid UTF-8 name was accepted',
  )
  const noName = Buffer.concat([body.subarray(0, 22), Buffer.from([0])])
  assert.throws(
    () => decodeInstrumentLink(resign(noName)),
    Error,
    'empty name was accepted',
  )
  ok(
    'payloads with a valid CRC but set padding, bad UTF-8 or no name are rejected',
  )
}

{
  // what the bank + accepts: the whole URL, the bare token, padded with spaces
  const { name, inst } = split(factory[7])
  const url = instrumentLinkUrl('https://example.com/system#admin', name, inst)
  const token = new URL(url).searchParams.get(SHARE_PARAM)
  for (const pasted of [url, token, `  ${url}\n`, ` ${token} `]) {
    const got = parseInstrumentLink(pasted)
    assert.equal(got.name, name)
    assert.deepEqual(
      got.instrument,
      inst,
      `instrument from ${JSON.stringify(pasted.slice(0, 12))}`,
    )
  }
  assert.throws(() => parseInstrumentLink('   '), /nothing pasted/)
  assert.throws(
    () => parseInstrumentLink('https://example.com/system'),
    /carries no instrument/,
  )
  assert.throws(() => parseInstrumentLink('hello'), /no version/)
  assert.throws(
    () => parseInstrumentLink(token.slice(0, -3)),
    Error,
    'a truncated token was accepted',
  )
  ok(
    'parseInstrumentLink: URL or token, trimmed; empty, bare URL, junk and truncation rejected',
  )
}

// ---- patch link (?p=): the Patch bar's 🔗 ----
const lib = Object.fromEntries(
  factory.map(({ name, ...instrument }, i) => [
    `f${i}`,
    { id: `f${i}`, name, system: true, instrument },
  ]),
)
const cellOf = (id, sound = lib[id].instrument) => ({ ...sound, origin: id })
const makePatch = (name, cell, lfo = [0, 0, 0, 0]) => ({
  id: 'local-id',
  name,
  routing: [3, 2, 1, 0, 3, 3],
  scenes: [0, 1, 2, 3].map((sid) => ({
    lfo: lfo[sid],
    channels: [0, 1, 2, 3, 4, 5].map((cid) => cell(sid * 6 + cid)),
  })),
})
const BASE = 'https://cv2612.example/'
const urlLen = (p, l = lib) => patchLinkUrl(BASE, p, l).length
const sound = ({ origin: _o, ...inst }) => inst
// the patch a link should give back: every cell's origin named by its library entry
const expectBack = (p, l = lib) =>
  p.scenes.map((s) => s.channels.map((c) => [l[c.origin].name, sound(c)]))
const gotBack = (file) =>
  file.patch.scenes.map((s) =>
    s.channels.map((c) => [file.sources[c.origin].name, sound(c)]),
  )

{
  assert.deepEqual(
    PATCH_LAYOUT_V1,
    { lfo: getParamMeta('lfo').bits, routing: getParamMeta('lr').bits },
    'the patch link layout drifted from the editor bit widths',
  )
  const p = makePatch('Spread', (i) => cellOf(`f${i}`), [0, 3, 5, 7])
  const token = encodePatchLink(p, lib)
  assert.match(
    token,
    /^1\.[A-Za-z0-9_-]+$/,
    'patch token is version 1 base64url',
  )
  const file = decodePatchLink(token)
  assert.equal(file.patch.name, 'Spread')
  assert.deepEqual(file.patch.routing, p.routing, 'routing survives')
  assert.deepEqual(
    file.patch.scenes.map((s) => s.lfo),
    [0, 3, 5, 7],
    'scene LFOs survive',
  )
  assert.deepEqual(
    gotBack(file),
    expectBack(p),
    'cells and origin names survive',
  )
  assert.equal(Object.keys(file.sources).length, 24, 'one source per origin')
  assert.ok(
    isPatchShape(file.patch, lib.f0.instrument),
    'a decoded link is a patch the app can store',
  )
  const fromUrl = patchLinkFromUrl(patchLinkUrl(`${BASE}system#admin`, p, lib))
  assert.deepEqual(fromUrl, file, 'read back from a full URL')
  assert.equal(patchLinkFromUrl(BASE), null, 'a plain URL carries no patch')
  assert.equal(
    new URL(patchLinkUrl(`${BASE}?i=x#y`, p, lib)).search.startsWith(
      `?${PATCH_PARAM}=`,
    ),
    true,
    'the link drops the page query and hash',
  )
  ok(
    'patch link: name, LFOs, routing, 24 cells and their origin names round-trip',
  )
}

{
  // edited cells keep their own sound and still name their origin
  const edited = (i) =>
    i % 5 === 0
      ? cellOf('f3', {
          ...lib.f3.instrument,
          fb: (lib.f3.instrument.fb + 1) % 8,
        })
      : cellOf('f3')
  const p = makePatch('Edits', edited)
  const file = decodePatchLink(encodePatchLink(p, lib))
  assert.deepEqual(gotBack(file), expectBack(p), 'edited cells round-trip')
  assert.deepEqual(
    Object.values(file.sources).map((s) => [s.name, s.instrument]),
    [[lib.f3.name, lib.f3.instrument]],
    'the origin carries the saved sound, not the edit',
  )
  // detune 7 and 3 sound alike; the link keeps the exact bits apart
  const det7 = {
    ...lib.f4.instrument,
    operators: lib.f4.instrument.operators.map((o) =>
      o.det === 3 ? { ...o, det: 7 } : o,
    ),
  }
  assert.notDeepEqual(det7, lib.f4.instrument, 'fixture: f4 has a detune 3')
  const q = makePatch('Det', (i) => (i ? cellOf('f4') : cellOf('f4', det7)))
  assert.deepEqual(
    gotBack(decodePatchLink(encodePatchLink(q, lib))),
    expectBack(q),
    'detune 7 is not folded into 3',
  )
  ok(
    'patch link: edited cells carry their sound beside their origin, exact to the bit',
  )
}

{
  // dedupe: identical sounds are stored once, so repeats cost a few bits per cell
  const one = (id) => makePatch('Init patch', () => cellOf(id))
  const sizes = {
    allInit: urlLen(one('f0')),
    oneFactory: urlLen(one('f20')),
    spread24: urlLen(makePatch('My patch', (i) => cellOf(`f${i}`))),
    spreadLongest: urlLen(
      makePatch('My patch', (i) =>
        cellOf(
          Object.keys(lib).sort(
            (a, b) =>
              Buffer.byteLength(lib[b].name) - Buffer.byteLength(lib[a].name),
          )[i],
        ),
      ),
    ),
  }
  // worst: 24 origins named with 60 four-byte characters, every cell edited away from its origin
  const worstLib = Object.fromEntries(
    Array.from({ length: 24 }, (_, i) => [
      `w${i}`,
      {
        id: `w${i}`,
        name: '𝄞'.repeat(60),
        system: false,
        instrument: lib[`f${i}`].instrument,
      },
    ]),
  )
  const worst = makePatch('𝄞'.repeat(60), (i) =>
    cellOf(`w${i}`, {
      ...lib[`f${i + 19}`].instrument,
      fb: (lib[`f${i + 19}`].instrument.fb + 1) % 8,
    }),
  )
  const asciiWorstLib = Object.fromEntries(
    Object.entries(worstLib).map(([k, e]) => [
      k,
      { ...e, name: `${'x'.repeat(57)}${k.padStart(3, '0')}` },
    ]),
  )
  sizes.worstAscii = urlLen({ ...worst, name: 'y'.repeat(60) }, asciiWorstLib)
  sizes.worst = urlLen(worst, worstLib)
  const file = decodePatchLink(
    new URL(patchLinkUrl(BASE, worst, worstLib)).searchParams.get(PATCH_PARAM),
  )
  assert.deepEqual(
    gotBack(file),
    expectBack(worst, worstLib),
    'the worst case round-trips',
  )
  assert.equal(
    new Set(
      file.patch.scenes.flatMap((s) =>
        s.channels.map((c) => JSON.stringify(sound(c))),
      ),
    ).size + Object.keys(file.sources).length,
    PATCH_MAX_SOUNDS,
    'the worst case uses every sound the format allows',
  )
  console.log(`patch link URL lengths on ${BASE}: ${JSON.stringify(sizes)}`)
  assert.ok(
    sizes.allInit <= 100,
    `all-Init patch link is ${sizes.allInit} chars`,
  )
  assert.ok(
    sizes.oneFactory <= 120,
    `a one-sound patch link is ${sizes.oneFactory} chars`,
  )
  assert.ok(
    sizes.spread24 <= 1300,
    `24 factory sounds: ${sizes.spread24} chars`,
  )
  assert.ok(
    sizes.worstAscii <= 4000,
    `worst ASCII case: ${sizes.worstAscii} chars`,
  )
  assert.ok(sizes.worst <= 10000, `worst case: ${sizes.worst} chars`)
  ok(
    `patch link sizes: dedupe keeps a one-sound patch at ${sizes.allInit} chars, 24 factory at ${sizes.spread24}, worst ${sizes.worst}`,
  )
}

{
  // the library placement a link goes through: one source per origin, each placed once
  const p = makePatch('Placed', (i) => cellOf(`f${i % 3}`))
  const file = decodePatchLink(encodePatchLink(p, lib))
  const placed = []
  const got = placeOrigins(
    file,
    () => false,
    (name) => {
      placed.push(name)
      return `lib-${placed.length}`
    },
  )
  assert.deepEqual(
    placed,
    [lib.f0.name, lib.f1.name, lib.f2.name],
    'each origin placed once',
  )
  assert.deepEqual(
    got.scenes[3].channels.map((c) => c.origin),
    ['lib-1', 'lib-2', 'lib-3', 'lib-1', 'lib-2', 'lib-3'],
  )
  ok('a patch link places each of its instruments once, cells pointing at them')
}

{
  const p = makePatch('Damage', (i) => cellOf(`f${i % 4}`))
  const token = encodePatchLink(p, lib)
  const body = Buffer.from(token.slice(2), 'base64url')
  let flips = 0
  for (let i = 0; i < body.length; i++)
    for (let b = 0; b < 8; b++) {
      const bad = Buffer.from(body)
      bad[i] ^= 1 << b
      assert.throws(
        () => decodePatchLink(`1.${bad.toString('base64url')}`),
        /damaged/,
        `flipping bit ${b} of byte ${i} was accepted`,
      )
      flips++
    }
  assert.throws(
    () => decodePatchLink(`1.${body.subarray(0, -1).toString('base64url')}`),
    /damaged/,
  )
  assert.throws(
    () => decodePatchLink(`3.${body.toString('base64url')}`),
    /version 3; this editor reads 1, 2/,
  )
  assert.throws(
    () => decodePatchLink(`2.${body.toString('base64url')}`),
    /damaged/,
    'a v1 body read with the v2 layout must not decode',
  )
  assert.throws(() => decodePatchLink(body.toString('base64url')), /no version/)
  // valid CRC, broken structure: trailing bytes, an origin index past the table
  const resign = (bytes) => {
    const out = Buffer.alloc(bytes.length + 4)
    bytes.copy(out)
    out.writeUInt32BE(crc32_push(0xffffffff, bytes), bytes.length)
    return `1.${out.toString('base64url')}`
  }
  const inner = body.subarray(0, -4)
  assert.deepEqual(
    gotBack(decodePatchLink(resign(inner))),
    expectBack(p),
    'resign is faithful',
  )
  assert.throws(
    () => decodePatchLink(resign(Buffer.concat([inner, Buffer.from([0])]))),
    /damaged/,
    'trailing byte accepted',
  )
  const noSounds = Buffer.from(inner)
  noSounds[0] = 0
  assert.throws(
    () => decodePatchLink(resign(noSounds)),
    /damaged/,
    'zero sounds accepted',
  )
  const tooMany = Buffer.from(inner)
  tooMany[0] = PATCH_MAX_SOUNDS + 1
  assert.throws(
    () => decodePatchLink(resign(tooMany)),
    /damaged/,
    'too many sounds accepted',
  )
  assert.throws(
    () =>
      encodePatchLink(
        makePatch('Lost', (i) =>
          i === 7 ? { ...lib.f0.instrument, origin: 'gone' } : cellOf('f0'),
        ),
        lib,
      ),
    /scene B voice 2: its instrument is not in the library/,
  )
  assert.throws(
    () =>
      encodePatchLink(
        makePatch('   ', () => cellOf('f0')),
        lib,
      ),
    /name/,
  )
  ok(
    `patch link: all ${flips} single-bit flips, truncation, unknown version, bad structure and a missing origin are rejected`,
  )
}

// the v1 wire layout written out by hand; a scene link has no name (null) and no routing ([])
const bitsOf = (n) => (n > 1 ? Math.ceil(Math.log2(n)) : 0)
const packByHand = ({
  name,
  sounds,
  lfo,
  routing,
  originSounds,
  cells,
  originNames,
}) => {
  const bits = []
  const put = (v, w) => {
    for (let i = w - 1; i >= 0; i--) bits.push((v >> i) & 1)
  }
  const ws = bitsOf(sounds.length)
  const wo = bitsOf(originSounds.length)
  for (const inst of sounds) {
    for (const [k, w] of LAYOUT_V2.channel) put(inst[k], w)
    for (const op of inst.operators)
      for (const [k, w] of LAYOUT_V2.operator) put(op[k], w)
  }
  for (const v of lfo) put(v, 3)
  for (const v of routing) put(v, 2)
  for (const v of originSounds) put(v, ws)
  for (const c of cells) {
    put(c.o, wo)
    put(c.s === null ? 0 : 1, 1)
    if (c.s !== null) put(c.s, ws)
  }
  while (bits.length % 8) bits.push(0)
  const packed = Buffer.from(
    Array.from({ length: bits.length / 8 }, (_, i) =>
      bits.slice(i * 8, i * 8 + 8).reduce((a, b) => (a << 1) | b, 0),
    ),
  )
  const names = [...(name === null ? [] : [name]), ...originNames].map((n) => {
    const b = Buffer.from(n, 'utf8')
    return Buffer.concat([Buffer.from([b.length]), b])
  })
  const body = Buffer.concat([
    Buffer.from([sounds.length, originSounds.length]),
    packed,
    ...names,
  ])
  const crc = Buffer.alloc(4)
  crc.writeUInt32BE(crc32_push(0xffffffff, body))
  return `1.${Buffer.concat([body, crc]).toString('base64url')}`
}

{
  // the v1 wire layout written out by hand: it must match the encoder byte for byte, and
  // payloads with a valid CRC but a non-canonical structure are rejected
  const a = lib.f0.instrument
  const b = lib.f1.instrument
  const spec = {
    name: 'Hand',
    sounds: [a, b],
    lfo: [1, 2, 3, 4],
    routing: [3, 2, 1, 0, 3, 3],
    originSounds: [0],
    cells: Array.from({ length: 24 }, (_, i) => ({
      o: 0,
      s: i === 5 ? 1 : null,
    })),
    originNames: [lib.f0.name],
  }
  const p = makePatch('Hand', (i) => cellOf('f0', i === 5 ? b : a), spec.lfo)
  assert.equal(
    encodePatchLink(p, lib),
    packByHand(spec),
    'the encoder drifted from the frozen v1 layout',
  )
  const bad = {
    'an unused sound': { ...spec, sounds: [a, b, lib.f2.instrument] },
    'an unused origin': {
      ...spec,
      originSounds: [0, 1],
      originNames: ['x', 'y'],
    },
    'an edited cell equal to its origin': {
      ...spec,
      cells: spec.cells.map((c, i) => (i === 3 ? { o: 0, s: 0 } : c)),
    },
    'an origin index past the table': {
      ...spec,
      originSounds: [0, 0, 0],
      originNames: ['x', 'y', 'z'],
      cells: spec.cells.map((c, i) => ({ ...c, o: i === 0 ? 3 : i % 3 })),
    },
    'an empty origin name': { ...spec, originNames: [''] },
  }
  for (const [what, token] of Object.entries(bad).map(([k, v]) => [
    k,
    packByHand(v),
  ]))
    assert.throws(() => decodePatchLink(token), /damaged/, `accepted ${what}`)
  ok(
    `patch link v1 layout frozen byte for byte; ${Object.keys(bad).length} non-canonical payloads with a valid CRC rejected`,
  )
}

// ---- scene link (?s=): the Patch bar's 🔗 with one whole scene selected ----
// the scene a link should give back: its LFO, and each voice as [origin name, exact sound]
const expectScene = (p, sid, l = lib) => ({
  lfo: p.scenes[sid].lfo,
  voices: p.scenes[sid].channels.map((c) => [l[c.origin].name, sound(c)]),
})
const gotScene = (shared) => ({
  lfo: shared.scene.lfo,
  voices: shared.scene.channels.map((c) => [
    shared.sources[c.origin].name,
    sound(c),
  ]),
})

{
  const edit = (id) => ({
    ...lib[id].instrument,
    fb: (lib[id].instrument.fb + 1) % 8,
  })
  const p = makePatch(
    'Scenes',
    (i) => (i === 8 ? cellOf('f8', edit('f8')) : cellOf(`f${i}`)),
    [0, 6, 2, 1],
  )
  const token = encodeSceneLink(p, 1, lib)
  assert.match(
    token,
    /^1\.[A-Za-z0-9_-]+$/,
    'scene token is version 1 base64url',
  )
  const shared = decodeSceneLink(token)
  assert.deepEqual(
    gotScene(shared),
    expectScene(p, 1),
    'scene B: its LFO and six voices, the edited one exact to the bit',
  )
  assert.deepEqual(
    gotScene(shared).voices[2][1],
    edit('f8'),
    'B3 keeps its edit',
  )
  assert.deepEqual(
    Object.keys(shared.scene),
    ['lfo', 'channels'],
    'a scene link carries no routing and no patch name',
  )
  assert.equal(shared.scene.channels.length, 6)
  assert.deepEqual(
    Object.values(shared.sources).map((s) => s.name),
    [6, 7, 8, 9, 10, 11].map((i) => lib[`f${i}`].name),
    'one source per origin, the saved sound named by its library entry',
  )
  assert.deepEqual(
    shared.sources['link:2'].instrument,
    lib.f8.instrument,
    'the origin carries the saved sound, not the edit',
  )
  const url = sceneLinkUrl(`${BASE}?p=x#y`, p, 1, lib)
  assert.equal(
    new URL(url).search.startsWith(`?${SCENE_PARAM}=`),
    true,
    'the link drops the page query and hash',
  )
  assert.equal(SCENE_PARAM, 's')
  assert.deepEqual(sceneLinkFromUrl(url), shared, 'read back from a full URL')
  assert.equal(sceneLinkFromUrl(BASE), null, 'a plain URL carries no scene')
  assert.equal(
    patchLinkFromUrl(url),
    null,
    'a scene URL is not read as a patch',
  )
  // where the scene sat does not enter the link: B of one patch == A of another holding it
  const q = {
    ...p,
    routing: [0, 0, 0, 0, 0, 0],
    scenes: [p.scenes[1], p.scenes[0], p.scenes[2], p.scenes[3]],
  }
  assert.equal(
    encodeSceneLink(q, 0, lib),
    token,
    'the same scene encodes to the same token wherever it sits, whatever the routing',
  )
  for (const sid of [0, 2, 3])
    assert.deepEqual(
      gotScene(decodeSceneLink(encodeSceneLink(p, sid, lib))),
      expectScene(p, sid),
      `scene ${'ABCD'[sid]} round-trips`,
    )
  ok(
    'scene link: LFO, six voices, edits and origin names round-trip; no routing, no name; position-independent',
  )
}

{
  // dedupe: six identical voices store one sound and one origin
  const p = makePatch('Same', () => cellOf('f20'), [0, 0, 5, 0])
  const shared = decodeSceneLink(encodeSceneLink(p, 2, lib))
  assert.deepEqual(gotScene(shared), expectScene(p, 2))
  assert.equal(Object.keys(shared.sources).length, 1, 'one origin')
  const body = Buffer.from(encodeSceneLink(p, 2, lib).slice(2), 'base64url')
  assert.deepEqual(
    [body[0], body[1]],
    [1, 1],
    'one sound, one origin on the wire',
  )
  // two cells edited the same way share one sound; detune 7 stays apart from 3
  const det7 = {
    ...lib.f4.instrument,
    operators: lib.f4.instrument.operators.map((o) =>
      o.det === 3 ? { ...o, det: 7 } : o,
    ),
  }
  const r = makePatch('Det', (i) =>
    i === 1 || i === 4 ? cellOf('f4', det7) : cellOf('f4'),
  )
  const rb = Buffer.from(encodeSceneLink(r, 0, lib).slice(2), 'base64url')
  assert.deepEqual(
    [rb[0], rb[1]],
    [2, 1],
    'two sounds (saved, det 7), one origin',
  )
  assert.deepEqual(
    gotScene(decodeSceneLink(encodeSceneLink(r, 0, lib))),
    expectScene(r, 0),
    'detune 7 is not folded into 3',
  )
  const sizes = {
    oneSound: sceneLinkUrl(BASE, p, 2, lib).length,
    sixFactory: sceneLinkUrl(
      BASE,
      makePatch('Six', (i) => cellOf(`f${i}`)),
      0,
      lib,
    ).length,
  }
  console.log(`scene link URL lengths on ${BASE}: ${JSON.stringify(sizes)}`)
  assert.ok(
    sizes.oneSound <= 100,
    `a one-sound scene link is ${sizes.oneSound} chars`,
  )
  assert.ok(
    sizes.sixFactory <= 400,
    `six factory sounds: ${sizes.sixFactory} chars`,
  )
  ok(
    `scene link dedupe: six identical voices = 1 sound 1 origin (${sizes.oneSound} chars), six factory ${sizes.sixFactory}`,
  )
}

{
  // the library placement a scene goes through: each origin placed once
  const p = makePatch('Placed', (i) => cellOf(`f${i % 2}`))
  const shared = decodeSceneLink(encodeSceneLink(p, 3, lib))
  const placed = []
  const origin = originPlacer(
    shared.sources,
    () => false,
    (name) => {
      placed.push(name)
      return `lib-${placed.length}`
    },
  )
  assert.deepEqual(
    shared.scene.channels.map((c) => origin(c.origin)),
    ['lib-1', 'lib-2', 'lib-1', 'lib-2', 'lib-1', 'lib-2'],
  )
  assert.deepEqual(
    placed,
    [lib.f0.name, lib.f1.name],
    'each origin placed once',
  )
  ok('a scene link places each of its instruments once, cells pointing at them')
}

{
  const p = makePatch('Damage', (i) => cellOf(`f${i % 4}`), [1, 2, 3, 4])
  const token = encodeSceneLink(p, 1, lib)
  const body = Buffer.from(token.slice(2), 'base64url')
  let flips = 0
  for (let i = 0; i < body.length; i++)
    for (let b = 0; b < 8; b++) {
      const bad = Buffer.from(body)
      bad[i] ^= 1 << b
      assert.throws(
        () => decodeSceneLink(`1.${bad.toString('base64url')}`),
        /damaged/,
        `flipping bit ${b} of byte ${i} was accepted`,
      )
      flips++
    }
  for (let n = 1; n < body.length; n++)
    assert.throws(
      () => decodeSceneLink(`1.${body.subarray(0, n).toString('base64url')}`),
      /damaged/,
      `a link cut to ${n} bytes was accepted`,
    )
  assert.throws(
    () => decodeSceneLink(`3.${body.toString('base64url')}`),
    /version 3; this editor reads 1, 2/,
  )
  assert.throws(
    () => decodeSceneLink(`2.${body.toString('base64url')}`),
    /damaged/,
    'a v1 scene body read with the v2 layout must not decode',
  )
  assert.throws(() => decodeSceneLink(body.toString('base64url')), /no version/)
  // the other kinds of link, CRC intact: never read as a scene, and a scene never as a patch
  assert.throws(
    () => decodeSceneLink(encodePatchLink(p, lib)),
    /damaged/,
    'a patch token read as a scene',
  )
  assert.throws(
    () =>
      decodeSceneLink(
        encodePatchLink(
          makePatch('One', () => cellOf('f0')),
          lib,
        ),
      ),
    /damaged/,
    'a one-sound patch token read as a scene',
  )
  assert.throws(
    () => decodePatchLink(token),
    /damaged/,
    'a scene token read as a patch',
  )
  const resign = (bytes) => {
    const out = Buffer.alloc(bytes.length + 4)
    bytes.copy(out)
    out.writeUInt32BE(crc32_push(0xffffffff, bytes), bytes.length)
    return `1.${out.toString('base64url')}`
  }
  const inner = body.subarray(0, -4)
  assert.deepEqual(
    gotScene(decodeSceneLink(resign(inner))),
    expectScene(p, 1),
    'resign is faithful',
  )
  const withByte = (i, v) => {
    const b = Buffer.from(inner)
    b[i] = v
    return resign(b)
  }
  const bad = {
    'a trailing byte': resign(Buffer.concat([inner, Buffer.from([0])])),
    'zero sounds': withByte(0, 0),
    [`${SCENE_MAX_SOUNDS + 1} sounds`]: withByte(0, SCENE_MAX_SOUNDS + 1),
    'zero origins': withByte(1, 0),
    '7 origins': withByte(1, 7),
  }
  for (const [what, t] of Object.entries(bad))
    assert.throws(() => decodeSceneLink(t), /damaged/, `accepted ${what}`)
  assert.throws(
    () =>
      encodeSceneLink(
        makePatch('Lost', (i) =>
          i === 9 ? { ...lib.f0.instrument, origin: 'gone' } : cellOf('f0'),
        ),
        1,
        lib,
      ),
    /scene B voice 4: its instrument is not in the library/,
  )
  ok(
    `scene link: all ${flips} single-bit flips, every truncation, unknown version, patch/scene confusion and ${Object.keys(bad).length} bad structures are rejected`,
  )
}

{
  // the scene v1 layout by hand: [sounds][origins], sounds, 1 LFO, origin sounds, 6 cells, pad,
  // origin names (no patch name, no routing), CRC-32
  const a = lib.f0.instrument
  const b = lib.f1.instrument
  const spec = {
    name: null,
    sounds: [a, b, lib.f2.instrument],
    lfo: [6],
    routing: [],
    originSounds: [0, 2],
    cells: [
      { o: 0, s: null },
      { o: 0, s: 1 },
      { o: 1, s: null },
      { o: 0, s: null },
      { o: 1, s: 1 },
      { o: 0, s: null },
    ],
    originNames: [lib.f0.name, lib.f2.name],
  }
  const p = makePatch(
    'Hand',
    (i) => {
      const cid = i % 6
      if (cid === 1 || cid === 4) return cellOf(cid === 1 ? 'f0' : 'f2', b)
      return cellOf(cid === 2 ? 'f2' : 'f0')
    },
    [0, 0, 6, 0],
  )
  assert.equal(
    encodeSceneLink(p, 2, lib),
    packByHand(spec),
    'the scene encoder drifted from the frozen v1 layout',
  )
  const bad = {
    'an unused sound': { ...spec, sounds: [...spec.sounds, lib.f3.instrument] },
    'an unused origin': {
      ...spec,
      originSounds: [0, 2, 1],
      originNames: [...spec.originNames, 'z'],
    },
    'an edited cell equal to its origin': {
      ...spec,
      cells: spec.cells.map((c, i) => (i === 0 ? { o: 0, s: 0 } : c)),
    },
    'a patch name': { ...spec, name: 'Hand' },
    'a routing': { ...spec, routing: [3, 3, 3, 3, 3, 3] },
    'an empty origin name': { ...spec, originNames: ['', lib.f2.name] },
  }
  for (const [what, v] of Object.entries(bad))
    assert.throws(
      () => decodeSceneLink(packByHand(v)),
      /damaged/,
      `accepted ${what}`,
    )
  ok(
    `scene link v1 layout frozen byte for byte; ${Object.keys(bad).length} non-canonical payloads with a valid CRC rejected`,
  )
}

// ---- every cell's (origin, edited, bits) survives link + library placement ----
{
  const canon = (i) =>
    JSON.stringify([
      Object.values(ChannelParamEnum).map((k) => i[k]),
      i.operators.map((o) => Object.values(OperatorParamEnum).map((k) => o[k])),
    ])
  const cut60 = (n) => [...n.trim()].slice(0, 60).join('')
  const nameOk = (got, want) =>
    got === cut60(want) ||
    (got.startsWith(cut60(want)) &&
      /^ \(\d+\)$/.test(got.slice(cut60(want).length)))
  // what the app's addSharedInstrument does: place, then add under the placed name
  const importInto = (target) => {
    let n = 0
    return (name, inst) => {
      const r = placeInLibrary(Object.values(target), name, inst)
      if ('reuse' in r) return r.reuse
      const id = `added${++n}`
      target[id] = { id, name: r.name, system: false, instrument: inst }
      return id
    }
  }
  const factoryLib = () => structuredClone(lib)
  const checkCells = (what, srcLib, srcScenes, target, gotScenes, sameLib) => {
    const map = new Map()
    srcScenes.forEach((sc, sid) => {
      sc.channels.forEach((c, cid) => {
        const at = `${what} ${'ABCD'[sid]}${cid + 1}`
        const b = gotScenes[sid].channels[cid]
        assert.equal(canon(b), canon(c), `${at}: sound bits changed`)
        assert.equal(
          sameInstrument(b, target[b.origin].instrument),
          sameInstrument(c, srcLib[c.origin].instrument),
          `${at}: edited flag changed`,
        )
        assert.ok(
          nameOk(target[b.origin].name, srcLib[c.origin].name),
          `${at}: origin ${srcLib[c.origin].name} came back as ${target[b.origin].name}`,
        )
        if (sameLib)
          assert.equal(b.origin, c.origin, `${at}: own link, other origin`)
        if (map.has(c.origin))
          assert.equal(map.get(c.origin), b.origin, `${at}: one origin split`)
        map.set(c.origin, b.origin)
      })
    })
    assert.equal(
      new Set(map.values()).size,
      map.size,
      `${what}: two origins merged into one library entry`,
    )
  }
  const fb = (x) => ({ ...x, fb: (x.fb + 1) % 8 })
  const byName = (n) => Object.keys(lib).find((k) => lib[k].name === n)
  const [INIT, ORCH, PADS] = ['Init', 'Orch 01', '2OP Pads'].map(byName)
  const userLib = {
    ...lib,
    myPad: {
      id: 'myPad',
      name: 'My Pad',
      system: false,
      instrument: lib[INIT].instrument,
    },
    yourPad: {
      id: 'yourPad',
      name: 'Your Pad',
      system: false,
      instrument: lib[INIT].instrument,
    },
    myInit: {
      id: 'myInit',
      name: 'Init',
      system: false,
      instrument: fb(lib[ORCH].instrument),
    },
  }
  const owner = (i) =>
    [
      cellOf(INIT),
      cellOf(ORCH, fb(lib[ORCH].instrument)),
      cellOf(INIT),
      cellOf(INIT),
      cellOf(INIT),
      cellOf(INIT),
      cellOf(byName('DX Piano 03')),
      cellOf(PADS),
      cellOf(INIT),
      cellOf(byName('Harpsichord')),
      cellOf(INIT),
      cellOf(INIT),
      ...Array(6).fill(cellOf(PADS)),
      cellOf(INIT, fb(lib[ORCH].instrument)),
      cellOf(INIT),
      cellOf(INIT),
      cellOf(INIT),
      cellOf(INIT),
      cellOf(INIT),
    ][i]
  const userCell = (id) => ({ ...userLib[id].instrument, origin: id })
  const cases = {
    "the reported grid, D1 edited to A2's sound": [lib, owner],
    'My Pad = Init bits beside Init': [
      userLib,
      (i) => userCell(i % 2 ? 'myPad' : INIT),
    ],
    'two names, one sound': [
      userLib,
      (i) => userCell(['myPad', 'yourPad', INIT][i % 3]),
    ],
    'one name, two sounds': [userLib, (i) => userCell(i % 2 ? 'myInit' : INIT)],
    'one origin, different edits': [
      lib,
      (i) =>
        cellOf(
          ORCH,
          i % 3 ? { ...lib[ORCH].instrument, tl: i } : lib[ORCH].instrument,
        ),
    ],
  }
  let n = 0
  for (const [what, [srcLib, cell]] of Object.entries(cases)) {
    const p = makePatch(what.slice(0, 40), cell)
    for (const [where, target, sameLib] of [
      ['fresh', factoryLib(), false],
      ['own library', structuredClone(srcLib), true],
    ]) {
      const back = placeOrigins(
        decodePatchLink(encodePatchLink(p, srcLib)),
        () => false,
        importInto(target),
      )
      checkCells(
        `${what}, patch, ${where}`,
        srcLib,
        p.scenes,
        target,
        back.scenes,
        sameLib,
      )
      const into = structuredClone(target)
      const sc = decodeSceneLink(encodeSceneLink(p, 3, srcLib))
      const place = originPlacer(sc.sources, () => false, importInto(into))
      const scene = {
        ...sc.scene,
        channels: sc.scene.channels.map((c) => ({
          ...c,
          origin: place(c.origin),
        })),
      }
      checkCells(
        `${what}, scene D, ${where}`,
        srcLib,
        [p.scenes[3]],
        into,
        [scene],
        sameLib,
      )
      n++
    }
  }
  ok(
    `${n} link imports keep every cell's origin name, edited flag and sound bits; distinct origins stay distinct, an own link maps back to the same entries`,
  )
}

{
  // SSG-EG in one cell: patch and scene links move to v2 (sounds in LAYOUT_V3); without it they stay v1
  const withSsg = (i) => {
    const c = cellOf(`f${i % 5}`)
    if (i === 9) c.operators = c.operators.map((o, k) => ({ ...o, ssg: 8 + k }))
    return c
  }
  const p = makePatch('SSG', withSsg, [0, 1, 2, 3])
  const token = encodePatchLink(p, lib)
  assert.match(token, /^2\./, 'a patch using SSG-EG is a v2 patch link')
  assert.deepEqual(
    gotBack(decodePatchLink(token)),
    expectBack(p),
    'a v2 patch link gives back every cell, SSG-EG included',
  )
  const scene = encodeSceneLink(p, 1, lib)
  assert.match(scene, /^2\./, 'a scene using SSG-EG is a v2 scene link')
  assert.deepEqual(
    gotScene(decodeSceneLink(scene)),
    expectScene(p, 1),
    'a v2 scene link gives back every voice, SSG-EG included',
  )
  assert.match(
    encodeSceneLink(p, 0, lib),
    /^1\./,
    'a scene without SSG-EG stays a v1 link, which older editors open',
  )
  ok('SSG-EG: patch and scene links carry it as v2, and stay v1 without it')
}

console.log(`${passed} passed`)
