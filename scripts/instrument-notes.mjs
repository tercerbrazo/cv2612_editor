// How many things a file loses on the way into a YM2612 instrument, counted from Furnace's
// reading of it (furnace-oracle.mjs): each must reach the user as one note.
const TOP = {
  alg: 7,
  fb: 7,
  fms: 7,
  ams: 3,
  mult: 15,
  dt: 7,
  tl: 127,
  rs: 3,
  ar: 31,
  dr: 31,
  d2r: 31,
  sl: 15,
  rr: 15,
  am: 1,
  ssgEnv: 15,
}
const over = (o, keys) => keys.filter((k) => o[k] > TOP[k]).length
const OP_FIELDS = {
  dmp: [
    'mult',
    'tl',
    'ar',
    'dr',
    'sl',
    'rr',
    'am',
    'rs',
    'dt',
    'd2r',
    'ssgEnv',
  ],
  tfi: ['mult', 'dt', 'tl', 'rs', 'ar', 'dr', 'd2r', 'rr', 'sl', 'ssgEnv'],
  vgi: ['mult', 'dt', 'tl', 'rs', 'ar', 'd2r', 'rr', 'sl', 'ssgEnv'],
  fuiOld: ['am', 'ar', 'dr', 'mult', 'rr', 'sl', 'rs', 'dt', 'd2r', 'ssgEnv'],
}

export function expectedNotes(ext, data, f) {
  const legacyFui = ext === 'fui' && data[0] === 0x2d // '-Furnace instr.-'
  let n = 0
  if (ext === 'dmp') n += over(f, ['fms', 'fb', 'alg', 'ams'])
  if (ext === 'tfi' || ext === 'vgi') n += over(f, ['alg', 'fb'])
  if (ext === 'vgi' && data[2] & 0xc8) n++
  if (legacyFui) n += over(f, ['alg', 'fb', 'fms', 'ams'])
  for (const o of f.ops) {
    if (ext === 'vgi' && o.dr & 0x60) n++
    if (ext === 'fui') {
      if (!o.enable) n++
      else if (legacyFui && o.tl > 127) n++
    }
    if (legacyFui) n += over(o, OP_FIELDS.fuiOld)
    else if (ext !== 'fui') n += over(o, OP_FIELDS[ext])
    if ((ext === 'dmp' || ext === 'fui') && o.dt2) n++
  }
  if (ext !== 'fui' && data.length > f.used) n++
  return n
}
