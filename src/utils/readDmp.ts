import { ImportReport, OP_NAMES } from './importReport.ts'

// DefleMask preset, as Furnace's loadDMP reads it (src/engine/fileOpsIns.cpp):
// https://github.com/tildearrow/furnace/blob/master/src/engine/fileOpsIns.cpp
const GENESIS_SYSTEMS = [0x02, 0x09] // Genesis; Neo Geo carries the same OPN FM data
const BODY = 4 + 4 * 11
const FM_MODE = 0x01
const notFm = (mode: number) =>
  mode === 0
    ? 'a standard (non-FM) instrument'
    : `an unknown instrument mode (${mode})`

const readDmp = (
  data: Uint8Array,
  r = new ImportReport(),
): Instrument | null => {
  const version = data[0]
  let header: number
  if (version === 0x0b) {
    if (!GENESIS_SYSTEMS.includes(data[1]))
      return r.reject(
        `made for another chip (system ${data[1]}), not the YM2612`,
      )
    if (data[2] !== FM_MODE) return r.reject(notFm(data[2]))
    header = 3
  } else if (version === 0x0a) {
    if (data[1] !== FM_MODE) return r.reject(notFm(data[1]))
    header = 2
  } else if (version >= 0x07 && version <= 0x09) {
    if (data[1] !== FM_MODE) return r.reject(notFm(data[1]))
    // the third byte is the operator count except in a 51-byte file, where Furnace ignores it
    if (data.length > 3 + BODY && data[2] === 0)
      return r.reject('a 2-operator instrument; the YM2612 needs 4')
    header = 3
  } else {
    return r.reject(
      version === undefined
        ? 'an empty file'
        : `DMP version ${version} (this reads 7 to 11)`,
    )
  }
  if (data.length < header + BODY)
    return r.reject(`cut short: ${data.length} of ${header + BODY} bytes`)
  r.size(data.length, header + BODY)

  const fms = r.field('FMS', data[header], 3)
  const fb = r.field('feedback', data[header + 1], 3)
  const al = r.field('algorithm', data[header + 2], 3)
  const ams = r.field('AMS', data[header + 3], 2)

  const operators: Operator[] = OP_NAMES.map((name, op) => {
    const o = header + 4 + op * 11
    // low nibble DT1; the high nibble is DT2, which only the YM2151 has
    r.unsupported(name, 'DT2', data[o + 8] >> 4)
    return {
      mul: r.field(`${name} multiplier`, data[o + 0], 4),
      tl: r.field(`${name} level`, data[o + 1], 7),
      ar: r.field(`${name} attack`, data[o + 2], 5),
      d1: r.field(`${name} decay`, data[o + 3], 5),
      sl: r.field(`${name} sustain level`, data[o + 4], 4),
      rr: r.field(`${name} release`, data[o + 5], 4),
      am: r.field(`${name} AM`, data[o + 6], 1),
      rs: r.field(`${name} rate scaling`, data[o + 7], 2),
      det: r.detune(name, data[o + 8] & 0x0f),
      d2: r.field(`${name} decay 2`, data[o + 9], 5),
      ssg: r.field(`${name} SSG-EG`, data[o + 10], 4),
    }
  })

  return { fms, fb, al, ams, operators } as Instrument
}

export { readDmp }
