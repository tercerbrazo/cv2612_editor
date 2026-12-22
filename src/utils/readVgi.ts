import { ImportReport, OP_NAMES } from './importReport.ts'

/*
 * VGI (VGM Music Maker), 43 bytes: TFI plus a %00AA0FFF byte (AMS, FMS) after fb; each operator's
 * decay byte carries AM in bit 7. As Furnace's loadVGI: https://github.com/tildearrow/furnace/blob/master/src/engine/fileOpsIns.cpp
 */
const SIZE = 43

const readVGI = (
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
  if (data[2] & 0xc8)
    r.note(
      `the FMS/AMS byte ${data[2]} has bits set outside %00AA0FFF; they were ignored`,
    )
  const fms = data[2] & 0x07
  const ams = (data[2] >> 4) & 0x03

  const operators: Operator[] = OP_NAMES.map((name, i) => {
    const p = 3 + i * 10
    if (data[p + 5] & 0x60)
      r.note(
        `${name} decay byte ${data[p + 5]} has bits 5-6 set; they were ignored`,
      )
    return {
      mul: r.field(`${name} multiplier`, data[p + 0], 4),
      det: r.detune(name, data[p + 1]),
      tl: r.field(`${name} level`, data[p + 2], 7),
      rs: r.field(`${name} rate scaling`, data[p + 3], 2),
      ar: r.field(`${name} attack`, data[p + 4], 5),
      am: data[p + 5] >> 7,
      d1: data[p + 5] & 0x1f,
      d2: r.field(`${name} decay 2`, data[p + 6], 5),
      ssg: r.field(`${name} SSG-EG`, data[p + 9], 4),
      rr: r.field(`${name} release`, data[p + 7], 4),
      sl: r.field(`${name} sustain level`, data[p + 8], 4),
    }
  })

  return { fms, fb, al, ams, operators } as Instrument
}

export { readVGI }
