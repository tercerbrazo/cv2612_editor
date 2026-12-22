// DMP/TFI/VGI/FUI read and written as Furnace does (src/engine/fileOpsIns.cpp, instrument.cpp),
// independent of the editor's readers.

const DT_TO_CHIP = [7, 6, 5, 0, 1, 2, 3, 4] // fmsharedbase.h dtTable
const u16 = (d, o) => d[o] | (d[o + 1] << 8)
const u32 = (d, o) =>
  (d[o] | (d[o + 1] << 8) | (d[o + 2] << 16) | (d[o + 3] << 24)) >>> 0
const ascii = (d, o, s) =>
  o + s.length <= d.length &&
  [...s].every((c, i) => d[o + i] === c.charCodeAt(0))

const op0 = () => ({
  mult: 0,
  dt: 0,
  dt2: 0,
  tl: 0,
  rs: 0,
  ar: 0,
  dr: 0,
  d2r: 0,
  sl: 0,
  rr: 0,
  am: 0,
  ssgEnv: 0,
  enable: true,
})
const fm0 = () => ({
  alg: 0,
  fb: 0,
  fms: 0,
  ams: 0,
  ops: [op0(), op0(), op0(), op0()],
})
const refuse = (why) => ({ refused: why })

// --- loaders: Furnace's field values, before any chip masking -----------------

export function furnaceDmp(d) {
  if (!d.length) return refuse('empty')
  const version = d[0]
  if (version > 11) return refuse('version')
  let p = 1
  let sys = 2
  if (version >= 11) {
    sys = d[p++]
    if (![1, 2, 3, 4, 5, 6, 7, 0x17, 8, 9].includes(sys))
      return refuse('system')
  }
  let mode = 1
  if (version > 1) mode = d[p++]
  if (mode === undefined) return refuse('eof')
  if (!mode) return refuse('not FM')
  if (sys !== 2 && sys !== 9) return refuse('not OPN')
  const f = fm0()
  let ops = 4
  if (version < 10) {
    if (version > 1) {
      if (d.length === 51) p++
      else ops = d[p++] ? 4 : 2
    } else if (d.length === 49) p++
    else ops = d[p++] ? 2 : 4
  }
  if (version > 1) f.fms = d[p++]
  f.fb = d[p++]
  f.alg = d[p++]
  f.ams = d[p++]
  for (let j = 0; j < ops; j++) {
    const o = f.ops[j]
    for (const k of ['mult', 'tl', 'ar', 'dr', 'sl', 'rr', 'am', 'rs'])
      o[k] = d[p++]
    const dt = d[p++]
    o.dt2 = dt >> 4
    o.dt = dt & 15
    o.d2r = d[p++]
    o.ssgEnv = d[p++]
  }
  if (p > d.length) return refuse('eof')
  if (ops !== 4) return refuse('2-op')
  return { ...f, version, sys, used: p }
}

export function furnaceTfi(d) {
  if (d.length < 42) return refuse('eof')
  const f = fm0()
  f.alg = d[0]
  f.fb = d[1]
  let p = 2
  for (const o of f.ops)
    for (const k of [
      'mult',
      'dt',
      'tl',
      'rs',
      'ar',
      'dr',
      'd2r',
      'rr',
      'sl',
      'ssgEnv',
    ])
      o[k] = d[p++]
  return { ...f, used: p }
}

export function furnaceVgi(d) {
  if (d.length < 43) return refuse('eof')
  const f = fm0()
  f.alg = d[0]
  f.fb = d[1]
  f.fms = d[2] & 7
  f.ams = d[2] >> 4
  let p = 3
  for (const o of f.ops) {
    for (const k of [
      'mult',
      'dt',
      'tl',
      'rs',
      'ar',
      'dr',
      'd2r',
      'rr',
      'sl',
      'ssgEnv',
    ])
      o[k] = d[p++]
    if (o.dr & 0x80) {
      o.am = 1
      o.dr &= 0x7f
    }
  }
  return { ...f, used: p }
}

function insOld(d, p, version) {
  if (!ascii(d, p, 'INST')) return refuse('block')
  p += 4 + 4 + 2 // INST, length, version (ignored: the file header's counts)
  const type = d[p]
  p += 2
  while (p < d.length && d[p] !== 0) p++
  p++
  if (p + 8 + 4 * 32 > d.length) return refuse('eof')
  if (type !== 1) return refuse('type')
  const f = fm0()
  ;[f.alg, f.fb, f.fms, f.ams] = [d[p], d[p + 1], d[p + 2], d[p + 3]]
  const ops = d[p + 4]
  p += 8
  for (const o of f.ops) {
    for (const k of [
      'am',
      'ar',
      'dr',
      'mult',
      'rr',
      'sl',
      'tl',
      'dt2',
      'rs',
      'dt',
      'd2r',
      'ssgEnv',
    ])
      o[k] = d[p++]
    p += 8 // dam dvb egt ksl sus vib ws ksr
    o.enable = version >= 114 ? d[p] !== 0 : true
    p += 12 // enable, kvs, reserved
  }
  if (ops !== 4) return refuse('ops')
  return f
}

function insNew(d, version) {
  if (d.length < 8) return refuse('eof')
  if (u16(d, 6) !== 1) return refuse('type')
  let fm = null
  let p = 8
  while (p + 2 <= d.length) {
    if (ascii(d, p, 'EN')) break
    if (p + 4 > d.length) return refuse('eof')
    const code = String.fromCharCode(d[p], d[p + 1])
    const len = u16(d, p + 2)
    p += 4
    if (p + len > d.length) return refuse('eof')
    if (code === 'FM') fm = featureFM(d.subarray(p, p + len), version)
    p += len
  }
  return fm ?? refuse('no FM')
}

function featureFM(b, version) {
  const f = fm0()
  const count = b[0] & 15
  f.ops.forEach((o, i) => {
    o.enable = ((b[0] >> (4 + i)) & 1) === 1
  })
  f.alg = (b[1] >> 4) & 7
  f.fb = b[1] & 7
  const fms2 = (b[2] >> 5) & 7
  f.ams = (b[2] >> 3) & 3
  f.fms = b[2] & 7
  const ams2 = (b[3] >> 6) & 3
  if (version < 251) {
    if (fms2 > f.fms) f.fms = fms2
    if (ams2 > f.ams) f.ams = ams2
  }
  let p = version >= 224 ? 5 : 4
  if (count !== 4) return refuse('ops')
  if (p + 32 > b.length) return refuse('eof')
  for (const o of f.ops) {
    const x = b.subarray(p, p + 8)
    p += 8
    o.dt = (x[0] >> 4) & 7
    o.mult = x[0] & 15
    o.tl = x[1] & 127
    o.rs = (x[2] >> 6) & 3
    o.ar = x[2] & 31
    o.am = x[3] >> 7
    o.dr = x[3] & 31
    o.d2r = x[4] & 31
    o.sl = x[5] >> 4
    o.rr = x[5] & 15
    o.ssgEnv = x[6] & 15
    o.dt2 = (x[7] >> 3) & 3
  }
  return f
}

export function furnaceFui(d) {
  if (ascii(d, 0, 'FINS') || ascii(d, 0, 'FINB')) {
    if (d.length < 6) return refuse('eof')
    return insNew(d, u16(d, 4))
  }
  if (!ascii(d, 0, '-Furnace instr.-')) return refuse('magic')
  if (d.length < 0x18) return refuse('eof')
  return insOld(d, u32(d, 0x14), u16(d, 0x10))
}

export const FURNACE = {
  dmp: furnaceDmp,
  tfi: furnaceTfi,
  vgi: furnaceVgi,
  fui: furnaceFui,
}

// What the chip gets from Furnace's instrument (genesis.cpp commitState): the YM2612 bytes.
export function chipBytes(f) {
  const ch = [((f.fb & 7) << 3) | (f.alg & 7), ((f.ams & 3) << 4) | (f.fms & 7)]
  const ops = f.ops.map((o) => [
    (o.mult & 15) | (DT_TO_CHIP[o.dt & 7] << 4),
    o.enable ? o.tl & 127 : 127,
    (o.ar & 31) | ((o.rs & 3) << 6),
    (o.dr & 31) | ((o.am & 1) << 7),
    o.d2r & 31,
    (o.rr & 15) | ((o.sl & 15) << 4),
    o.ssgEnv & 15, // genesis.cpp: rWrite(baseAddr+ADDR_SSG,op.ssgEnv&15)
  ])
  return { ch, ops }
}

// --- writers: files shaped as Furnace and the trackers write them -------------

export function writeTfi(f) {
  return Uint8Array.from([
    f.alg,
    f.fb,
    ...f.ops.flatMap((o) => [
      o.mult,
      o.dt,
      o.tl,
      o.rs,
      o.ar,
      o.dr,
      o.d2r,
      o.rr,
      o.sl,
      o.ssgEnv,
    ]),
  ])
}

export function writeVgi(f) {
  return Uint8Array.from([
    f.alg,
    f.fb,
    (f.ams << 4) | f.fms,
    ...f.ops.flatMap((o) => [
      o.mult,
      o.dt,
      o.tl,
      o.rs,
      o.ar,
      o.dr | (o.am ? 0x80 : 0),
      o.d2r,
      o.rr,
      o.sl,
      o.ssgEnv,
    ]),
  ])
}

// version 11 as Furnace's saveDMP writes it (system 2 = Genesis); 8/9 carry an operator byte
export function writeDmpFile(f, { version = 11, sys = 2 } = {}) {
  const head =
    version >= 11
      ? [version, sys, 1]
      : version === 10
        ? [version, 1]
        : [version, 1, 1]
  return Uint8Array.from([
    ...head,
    f.fms,
    f.fb,
    f.alg,
    f.ams,
    ...f.ops.flatMap((o) => [
      o.mult,
      o.tl,
      o.ar,
      o.dr,
      o.sl,
      o.rr,
      o.am,
      o.rs,
      (o.dt2 << 4) | o.dt,
      o.d2r,
      o.ssgEnv,
    ]),
  ])
}

const le16 = (v) => [v & 255, (v >> 8) & 255]
const le32 = (v) => [v & 255, (v >> 8) & 255, (v >> 16) & 255, (v >>> 24) & 255]
const bytesOf = (s) => [...new TextEncoder().encode(s)]

// putInsData behind the 32-byte "-Furnace instr.-" header (Furnace 0.6.x save, oldFormat)
export function writeFuiOld(
  f,
  { version = 143, blockVersion = version, name = 'x' } = {},
) {
  const body = [
    ...le16(blockVersion),
    1,
    0,
    ...bytesOf(name),
    0,
    f.alg,
    f.fb,
    f.fms,
    f.ams,
    4,
    0,
    0,
    0,
    ...f.ops.flatMap((o) => [
      o.am,
      o.ar,
      o.dr,
      o.mult,
      o.rr,
      o.sl,
      o.tl,
      o.dt2,
      o.rs,
      o.dt,
      o.d2r,
      o.ssgEnv,
      0,
      0,
      0,
      0,
      0,
      0,
      0,
      0,
      o.enable ? 1 : 0,
      2,
      ...Array(10).fill(0),
    ]),
  ]
  const head = [
    ...bytesOf('-Furnace instr.-'),
    ...le16(version),
    0,
    0,
    ...le32(32),
    ...Array(8).fill(0),
  ]
  return Uint8Array.from([
    ...head,
    ...bytesOf('INST'),
    ...le32(body.length),
    ...body,
  ])
}

// putInsData2 for a .fui: FINS, version, type, then NA and FM features and EN
export function writeFuiNew(
  f,
  { version = 228, name = 'x', fms2 = 0, ams2 = 0 } = {},
) {
  const fmFeat = [
    f.ops.reduce((a, o, i) => a | (o.enable ? 16 << i : 0), 4),
    ((f.alg & 7) << 4) | (f.fb & 7),
    ((fms2 & 7) << 5) | ((f.ams & 3) << 3) | (f.fms & 7),
    ((ams2 & 3) << 6) | 32,
    ...(version >= 224 ? [0] : []),
    ...f.ops.flatMap((o) => [
      ((o.dt & 7) << 4) | (o.mult & 15),
      o.tl & 127,
      ((o.rs & 3) << 6) | (o.ar & 31),
      (o.am ? 128 : 0) | (o.dr & 31),
      o.d2r & 31,
      ((o.sl & 15) << 4) | (o.rr & 15),
      o.ssgEnv & 15,
      (o.dt2 & 3) << 3,
    ]),
  ]
  const na = [...bytesOf(name), 0]
  return Uint8Array.from([
    ...bytesOf('FINS'),
    ...le16(version),
    ...le16(1),
    ...bytesOf('NA'),
    ...le16(na.length),
    ...na,
    ...bytesOf('FM'),
    ...le16(fmFeat.length),
    ...fmFeat,
    ...bytesOf('EN'),
  ])
}

// --- random instruments ------------------------------------------------------

export function rng(seed) {
  let a = seed >>> 0
  return () => {
    a = (a + 0x6d2b79f5) >>> 0
    let t = a
    t = Math.imul(t ^ (t >>> 15), t | 1)
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61)
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

const WIDTH = {
  alg: 3,
  fb: 3,
  fms: 3,
  ams: 2,
  mult: 4,
  dt: 3,
  tl: 7,
  rs: 2,
  ar: 5,
  dr: 5,
  d2r: 5,
  sl: 4,
  rr: 4,
  am: 1,
}
// every field in its chip range; with `wide`, each one anywhere in its byte at that odds
export function randomFurnace(rnd, { wide = 0, extras = false } = {}) {
  const v = (k) => Math.floor(rnd() * (rnd() < wide ? 256 : 1 << WIDTH[k]))
  const f = fm0()
  for (const k of ['alg', 'fb', 'fms', 'ams']) f[k] = v(k)
  for (const o of f.ops) {
    for (const k of Object.keys(WIDTH)) if (k in o) o[k] = v(k)
    if (!wide) o.am &= 1
    if (extras) {
      o.ssgEnv = rnd() < 0.3 ? Math.floor(rnd() * 16) : 0
      o.dt2 = rnd() < 0.3 ? Math.floor(rnd() * 4) : 0
      o.enable = rnd() > 0.15
    }
  }
  return f
}
