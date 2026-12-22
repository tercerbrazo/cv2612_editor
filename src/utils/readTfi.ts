import { ImportReport, OP_NAMES } from './importReport.ts'

/*
 * TFI (TFM Music Maker), 42 bytes: alg, fb, then 4 operators x 10 bytes in register order
 * (S1, S3, S2, S4, which is also operators[] order): mul, dt, tl, rs, ar, dr, d2r, rr, sl, ssg-eg.
 * No AM, FMS or AMS. As Furnace's loadTFI: https://github.com/tildearrow/furnace/blob/master/src/engine/fileOpsIns.cpp
 */
const SIZE = 42

const readTfi = (
  data: Uint8Array,
  r = new ImportReport(),
): Instrument | null => {
  if (data.length < SIZE)
    return r.reject(
      data.length
        ? `cut short: ${data.length} of ${SIZE} bytes`
        : 'an empty file',
    )
  r.size(data.length, SIZE)

  const al = r.field('algorithm', data[0], 3)
  const fb = r.field('feedback', data[1], 3)

  const operators: Operator[] = OP_NAMES.map((name, i) => {
    const p = 2 + i * 10
    return {
      mul: r.field(`${name} multiplier`, data[p + 0], 4),
      det: r.detune(name, data[p + 1]),
      tl: r.field(`${name} level`, data[p + 2], 7),
      rs: r.field(`${name} rate scaling`, data[p + 3], 2),
      ar: r.field(`${name} attack`, data[p + 4], 5),
      d1: r.field(`${name} decay`, data[p + 5], 5),
      d2: r.field(`${name} decay 2`, data[p + 6], 5),
      ssg: r.field(`${name} SSG-EG`, data[p + 9], 4),
      rr: r.field(`${name} release`, data[p + 7], 4),
      sl: r.field(`${name} sustain level`, data[p + 8], 4),
      am: 0,
    }
  })

  return { al, fb, fms: 0, ams: 0, operators } as Instrument
}

export { readTfi }
