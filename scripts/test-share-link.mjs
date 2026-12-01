/*
 * Tests for the instrument share link (src/utils/shareLink.ts): every factory
 * instrument survives the round trip byte for byte, and every malformed link
 * is rejected whole, never half-loaded.
 */
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import {
  SHARE_PARAM,
  decodeInstrumentLink,
  encodeInstrumentLink,
  instrumentLinkFromUrl,
  placeInLibrary,
} from '../src/utils/shareLink.ts'

let passed = 0
const ok = (name) => {
  passed++
  console.log(`ok - ${name}`)
}
const factory = JSON.parse(readFileSync(new URL('../src/instruments.json', import.meta.url), 'utf8'))
const split = ({ name, ...inst }) => ({ name, inst })
const b64url = (s) => Buffer.from(s, 'utf8').toString('base64url')

{
  assert.equal(factory.length, 43, 'the factory bank changed size: update this test on purpose')
  for (const entry of factory) {
    const { name, inst } = split(entry)
    const token = encodeInstrumentLink(name, inst)
    assert.match(token, /^1\.[A-Za-z0-9_-]+$/, `${name}: token is not version 1 base64url`)
    assert.ok(token.length < 1000, `${name}: token is ${token.length} chars`)
    assert.deepEqual(decodeInstrumentLink(token), { name, instrument: inst }, `${name}: round trip differs`)
  }
  ok(`all ${factory.length} factory instruments survive the round trip`)
}

{
  const { name, inst } = split(factory[1])
  const url = `https://editor.example/?${SHARE_PARAM}=${encodeInstrumentLink(name, inst)}#monitor`
  assert.deepEqual(instrumentLinkFromUrl(url), { name, instrument: inst })
  assert.equal(instrumentLinkFromUrl('https://editor.example/'), null, 'a plain URL is not a link')
  assert.equal(instrumentLinkFromUrl('https://editor.example/?other=1'), null)
  ok('reads the instrument from a full URL, null when there is none')
}

{
  const { name, inst } = split(factory[1])
  const good = JSON.parse(Buffer.from(encodeInstrumentLink(name, inst).slice(2), 'base64url').toString())
  const tok = (obj) => '1.' + b64url(JSON.stringify(obj))
  const opOver = (k, v) => ({ ...good, operators: good.operators.map((o, i) => (i === 2 ? { ...o, [k]: v } : o)) })
  const { al: _al, ...noAl } = good
  const bad = {
    'empty': '',
    'no version': b64url('{}'),
    'unknown version': '2.' + b64url(JSON.stringify(good)),
    'not base64url': '1.@@@',
    'not JSON': '1.' + b64url('not json'),
    'JSON array': tok([1, 2, 3]),
    'missing channel param': tok(noAl),
    'channel param out of range': tok({ ...good, al: 8 }),
    'negative value': tok({ ...good, fb: -1 }),
    'fractional value': tok({ ...good, fb: 1.5 }),
    'string value': tok({ ...good, fb: '3' }),
    'three operators': tok({ ...good, operators: good.operators.slice(0, 3) }),
    'operator param out of range': tok(opOver('tl', 128)),
    'operator param missing': tok({ ...good, operators: good.operators.map(({ ar, ...o }) => o) }),
    'unknown field': tok({ ...good, extra: 1 }),
    'unknown operator field': tok(opOver('xx', 1)),
    'empty name': tok({ ...good, name: '   ' }),
    'name too long': tok({ ...good, name: 'x'.repeat(61) }),
    'name not a string': tok({ ...good, name: 7 }),
  }
  for (const [what, token] of Object.entries(bad))
    assert.throws(() => decodeInstrumentLink(token), Error, `accepted a link with ${what}`)
  ok(`rejects ${Object.keys(bad).length} kinds of malformed link`)
}

{
  const { inst } = split(factory[0])
  const token = encodeInstrumentLink('  Mi bajo  ', inst)
  assert.equal(decodeInstrumentLink(token).name, 'Mi bajo', 'name is trimmed')
  assert.throws(() => encodeInstrumentLink('', inst), Error, 'encoding an unnamed instrument')
  assert.throws(() => encodeInstrumentLink('x', { ...inst, al: 9 }), Error, 'encoding an out-of-range instrument')
  ok('encode validates too: a link it writes always decodes')
}

{
  const lib = factory.slice(0, 3).map((e, i) => ({ id: 'id' + i, ...split(e), instrument: split(e).inst }))
  const { name, inst } = split(factory[1])
  assert.deepEqual(placeInLibrary(lib, 'Otro nombre', inst), { reuse: 'id1' }, 'identical content is reused, whatever its name')
  const changed = { ...inst, fb: (inst.fb + 1) % 8 }
  assert.deepEqual(placeInLibrary(lib, name, changed), { name: `${name} (2)` }, 'taken name gets (2)')
  const lib2 = [...lib, { id: 'x', name: `${name} (2)`, instrument: { ...inst, fb: 99 } }]
  assert.deepEqual(placeInLibrary(lib2, name, changed), { name: `${name} (3)` }, 'and (3) after that')
  assert.deepEqual(placeInLibrary(lib, 'Nuevo', changed), { name: 'Nuevo' })
  ok('places a shared instrument: reuse identical, number taken names')
}

console.log(`${passed} passed`)
