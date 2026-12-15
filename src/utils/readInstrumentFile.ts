import { ImportReport } from './importReport.ts'
import { getParamMeta } from './paramsHelpers.ts'
import { readDmp } from './readDmp.ts'
import { readFui } from './readFui.ts'
import { readTfi } from './readTfi.ts'
import { readVGI } from './readVgi.ts'

const LOADER =
  'https://github.com/tildearrow/furnace/blob/master/src/engine/fileOpsIns.cpp'

// the readers follow Furnace's loaders; the .fui layouts also have written specs
export const INSTRUMENT_FORMATS = [
  { ext: 'dmp', app: 'DefleMask', spec: LOADER, read: readDmp },
  {
    ext: 'fui',
    app: 'Furnace',
    spec: 'https://github.com/tildearrow/furnace/blob/master/papers/newIns.md',
    read: readFui,
  },
  { ext: 'tfi', app: 'TFM Music Maker', spec: LOADER, read: readTfi },
  { ext: 'vgi', app: 'VGM Music Maker', spec: LOADER, read: readVGI },
] as const

const READERS: Record<
  string,
  (data: Uint8Array, r: ImportReport) => Instrument | null
> = Object.fromEntries(INSTRUMENT_FORMATS.map((f) => [f.ext, f.read]))

export const INSTRUMENT_FILE_ACCEPT = INSTRUMENT_FORMATS.map(
  (f) => `.${f.ext}`,
).join(',')

// past this many losses a file is noise, not an instrument with a few odd values
const MAX_NOTES = 8

const CHANNEL = ['al', 'fb', 'fms', 'ams'] as const
const OPERATOR = [
  'mul',
  'tl',
  'ar',
  'd1',
  'd2',
  'sl',
  'rr',
  'am',
  'rs',
  'det',
] as const

// every reader's output meets the editor's ranges, so a reader bug fails here instead of reaching the module
function assertInRange(inst: Instrument) {
  const check = (
    where: string,
    k: (typeof CHANNEL)[number] | (typeof OPERATOR)[number],
    v: unknown,
  ) => {
    if (
      !Number.isInteger(v) ||
      (v as number) < 0 ||
      (v as number) > getParamMeta(k).max
    )
      throw new Error(`reader produced ${where}${k} = ${v}`)
  }
  for (const k of CHANNEL) check('', k, inst[k])
  if (inst.operators?.length !== 4)
    throw new Error(`reader produced ${inst.operators?.length} operators`)
  for (const [i, op] of inst.operators.entries())
    for (const k of OPERATOR) check(`operator ${i + 1} `, k, op[k])
}

// throws with the reason a file is refused; notes are what an accepted file lost on the way in
export function readInstrumentFile(
  fileName: string,
  data: Uint8Array,
): { name: string; instrument: Instrument; notes: string[] } {
  const dot = fileName.lastIndexOf('.')
  const ext = dot < 0 ? '' : fileName.slice(dot + 1).toLowerCase()
  const read = READERS[ext]
  if (!read)
    throw new Error(
      `${fileName}: not an instrument file (${INSTRUMENT_FILE_ACCEPT})`,
    )
  const report = new ImportReport()
  const instrument = read(data, report)
  if (!instrument)
    throw new Error(
      `${fileName}: not a valid .${ext} instrument: ${report.reason}`,
    )
  if (report.notes.length > MAX_NOTES)
    throw new Error(
      `${fileName}: ${report.notes.length} values don't fit; this does not look like a .${ext} instrument`,
    )
  assertInRange(instrument)
  return { name: fileName.slice(0, dot), instrument, notes: report.notes }
}
