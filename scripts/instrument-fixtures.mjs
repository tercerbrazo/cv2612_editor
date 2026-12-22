// Instrument files in each import format, built from the published layouts; shared by
// the reader tests and the browser's import round trips.
export const tfiOp = (i) => [
  // mul, dt, tl, rs, ar, dr, d2r, rr, sl, ssg — distinct per op
  1 + i,
  3 + (i === 1 ? 2 : 0),
  10 * i,
  i % 4,
  31 - i,
  5 + i,
  2 + i,
  15 - i,
  i,
  0,
]
export const vgiOp = (i, am) => {
  const o = tfiOp(i)
  const dr = o[5] | (am ? 0x80 : 0)
  return [o[0], o[1], o[2], o[3], o[4], dr, o[6], o[7], o[8], o[9]]
}
export const dmpOp = (i) => [
  // mul, tl, ar, dr, sl, rr, am, rs, dt, d2r, ssg
  1 + i,
  20 + i,
  31 - i,
  6 + i,
  7 + i,
  15 - i,
  i % 2,
  i % 4,
  i === 2 ? 1 : 3,
  4 + i,
  0,
]
export const u16 = (v) => [v & 0xff, v >> 8]
export const u32 = (v) => [
  v & 0xff,
  (v >> 8) & 0xff,
  (v >> 16) & 0xff,
  (v >> 24) & 0xff,
]
export const legacyOp = (i, { enable = 1, ssg = 0, dt2 = 0 } = {}) => {
  const o = new Array(32).fill(0)
  // am, ar, dr, mult, rr, sl, tl, dt2, rs, dt, d2r, ssg ... enable at 20
  Object.assign(o, {
    0: i % 2,
    1: 31 - i,
    2: 6 + i,
    3: 1 + i,
    4: 15 - i,
    5: 7 + i,
    6: 20 + i,
    7: dt2,
    8: i % 4,
    9: i === 2 ? 7 : 3,
    10: 4 + i,
    11: ssg,
    20: enable,
  })
  return o
}
export const legacyFui = (
  ops,
  {
    version = 120,
    type = 1,
    opCount = 4,
    cut = 0,
    channel = [5, 6, 7, 1],
  } = {},
) => {
  const head = [
    ...new TextEncoder().encode('-Furnace instr.-'),
    ...u16(version),
    0,
    0,
    ...u32(0x18),
  ]
  const inst = [
    ...new TextEncoder().encode('INST'),
    ...u32(0),
    ...u16(version),
    type,
    0,
    ...new TextEncoder().encode('Bell'),
    0,
    ...channel,
    opCount,
    0,
    0,
    0,
    ...ops.flat(),
  ]
  const all = [...head, ...inst]
  return new Uint8Array(all.slice(0, all.length - cut))
}
export const finsOp = (i) => [
  ((i === 1 ? 7 : 3) << 4) | (1 + i),
  20 + i,
  ((i % 4) << 6) | (31 - i),
  ((i % 2) << 7) | (6 + i),
  4 + i,
  ((7 + i) << 4) | (15 - i),
  i === 3 ? 4 : 0,
  0,
]
export const fins = ({
  version = 230,
  flags = 0xf4,
  alFb = (5 << 4) | 6,
  b2 = (1 << 3) | 5,
  ops = [0, 1, 2, 3].map(finsOp),
  extra = [],
} = {}) => {
  const fm = [flags, alFb, b2, 0, ...(version >= 224 ? [0] : []), ...ops.flat()]
  return new Uint8Array([
    ...new TextEncoder().encode('FINS'),
    ...u16(version),
    ...u16(1),
    ...extra,
    0x46,
    0x4d,
    ...u16(fm.length),
    ...fm,
    0x45,
    0x4e,
  ])
}

const tfiFile = (al, fb) =>
  new Uint8Array([al, fb, ...[0, 1, 2, 3].flatMap(tfiOp)])
const vgiFile = (al, fb) =>
  new Uint8Array([
    al,
    fb,
    (2 << 4) | 5,
    ...[0, 1, 2, 3].flatMap((i) => vgiOp(i, i % 2 === 1)),
  ])
// one valid file per format the editor imports
export const SAMPLE_FILES = {
  tfi: tfiFile(2, 5),
  vgi: vgiFile(4, 3),
  fui: fins(),
  dmp: new Uint8Array([
    0x0b,
    0x02,
    0x01,
    7,
    6,
    5,
    1,
    ...[0, 1, 2, 3].flatMap(dmpOp),
  ]),
}

// any instrument (editor operator order = file order) in each layout above
export const ENCODE = {
  tfi: (inst) =>
    new Uint8Array([inst.al, inst.fb, ...inst.operators.flatMap(tfiOpOf)]),
  vgi: (inst) =>
    new Uint8Array([
      inst.al,
      inst.fb,
      (inst.ams << 4) | inst.fms,
      ...inst.operators.flatMap((o) => {
        const t = tfiOpOf(o)
        t[5] |= o.am << 7
        return t
      }),
    ]),
  fui: (inst) =>
    fins({
      alFb: (inst.al << 4) | inst.fb,
      b2: (inst.ams << 3) | inst.fms,
      ops: inst.operators.map((o) => [
        (o.det << 4) | o.mul,
        o.tl,
        (o.rs << 6) | o.ar,
        (o.am << 7) | o.d1,
        o.d2,
        (o.sl << 4) | o.rr,
        o.ssg,
        0,
      ]),
    }),
  fuiLegacy: (inst) =>
    legacyFui(
      inst.operators.map((o) => {
        const b = new Array(32).fill(0)
        Object.assign(b, {
          0: o.am,
          1: o.ar,
          2: o.d1,
          3: o.mul,
          4: o.rr,
          5: o.sl,
          6: o.tl,
          8: o.rs,
          9: o.det,
          10: o.d2,
          11: o.ssg,
          20: 1,
        })
        return b
      }),
      { channel: [inst.al, inst.fb, inst.fms, inst.ams] },
    ),
}
function tfiOpOf(o) {
  return [o.mul, o.det, o.tl, o.rs, o.ar, o.d1, o.d2, o.rr, o.sl, o.ssg]
}
