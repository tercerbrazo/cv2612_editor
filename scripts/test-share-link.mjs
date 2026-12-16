/*
 * Tests for the instrument share link (src/utils/shareLink.ts): every factory
 * instrument survives the round trip byte for byte, and every malformed link
 * is rejected whole, never half-loaded.
 */
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { ChannelParamEnum, OperatorParamEnum } from '../src/enums.ts'
import { getParamMeta } from '../src/utils/paramsHelpers.ts'
import {
  crc8,
  decodeInstrumentLink,
  encodeInstrumentLink,
  instrumentLinkFromUrl,
  instrumentLinkUrl,
  LAYOUT_V2,
  parseInstrumentLink,
  placeInLibrary,
  SHARE_PARAM,
} from '../src/utils/shareLink.ts'

let passed = 0
const ok = (name) => {
  passed++
  console.log(`ok - ${name}`)
}
const factory = JSON.parse(
  readFileSync(new URL('../src/instruments.json', import.meta.url), 'utf8'),
)
const split = ({ name, ...inst }) => ({ name, inst })
const b64url = (s) => Buffer.from(s, 'utf8').toString('base64url')

{
  assert.equal(
    factory.length,
    43,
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
    { reuse: 'id1' },
    'identical content is reused, whatever its name',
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
  ok('places a shared instrument: reuse identical, number taken names')
}

{
  const flat = (list) => list.map(([k, w]) => [k, w])
  for (const [part, keys] of [
    ['channel', Object.values(ChannelParamEnum)],
    ['operator', Object.values(OperatorParamEnum)],
  ]) {
    const layout = flat(LAYOUT_V2[part])
    assert.deepEqual(
      layout.map(([k]) => k).sort(),
      [...keys].sort(),
      `LAYOUT_V2.${part} must list every ${part} parameter once`,
    )
    for (const [k, w] of layout)
      assert.equal(
        w,
        getParamMeta(k).bits,
        `LAYOUT_V2 ${k} is ${w} bits, the editor uses ${getParamMeta(k).bits}`,
      )
  }
  ok('the frozen v2 layout covers every parameter at its editor bit width')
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
    'tab\there',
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

console.log(`${passed} passed`)
