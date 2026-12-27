// The morph options byte (settings CC MORPH_OPTIONS): fields, validity and presets come from the firmware
// (morphOptions.gen.ts); this file only names them for the panel.
import {
  MORPH_OPTS_FIELDS,
  MORPH_OPTS_VALID,
  MORPH_PRESETS,
} from './morphOptions.gen.ts'

type Fields = typeof MORPH_OPTS_FIELDS
export type MorphField = keyof Fields
type ValueNames<F extends MorphField> = Fields[F]['values'][number]
type PresetId = (typeof MORPH_PRESETS)[number]['id']

export const fieldOf = (code: number, f: MorphField): number => {
  const { shift, bits } = MORPH_OPTS_FIELDS[f]
  return (code >> shift) & ((1 << bits) - 1)
}
export const isMorphOptsValid = (code: number): boolean =>
  MORPH_OPTS_VALID.includes(code)

const FIELDS = Object.keys(MORPH_OPTS_FIELDS) as MorphField[]
// field f set to v: the valid code that keeps the most of the other fields; undefined if none has v
export const setField = (
  code: number,
  f: MorphField,
  v: number,
): number | undefined => {
  let best: number | undefined
  let kept = -1
  for (const c of MORPH_OPTS_VALID) {
    if (fieldOf(c, f) !== v) continue
    const same = FIELDS.filter((g) => fieldOf(c, g) === fieldOf(code, g)).length
    if (same > kept) [best, kept] = [c, same]
  }
  return best
}

export const PRESET_LABEL: Record<PresetId, string> = {
  sweep: 'Sweep (classic)',
  'scenes-jump': 'Scenes, structure jumps halfway',
  'glide-alg-note': 'Glide, algorithm per note',
  'glide-struct-note': 'Glide, structure per note',
}
export const CUSTOM_LABEL = 'Custom'
export const presetOf = (code: number): PresetId | undefined =>
  MORPH_PRESETS.find((p) => p.code === code)?.id

type Option<F extends MorphField> = {
  label: string
  help: string
  values: Record<ValueNames<F>, string>
}
// the panel's rows, in order; velocity has no row (see OPTION_ROWS)
export const OPTION: { [F in MorphField]: Option<F> } = {
  zone: {
    label: 'Pure zone around each scene',
    help: 'How far each side of the A–D marks the scene sounds pure. None: the classic sweep, every position a blend.',
    values: { NONE: 'none', NARROW: 'narrow', WIDE: 'wide' },
  },
  al_switch: {
    label: 'Algorithm switch (AL, plus RS/AM)',
    help: 'When the algorithm, RS and AM change: as you turn, halfway between scenes, or on the next note (a sounding note keeps its own).',
    values: { AS_YOU_TURN: 'as you turn', NEXT_NOTE: 'on the next note' },
  },
  keep: {
    label: 'Each note keeps its sound (knob affects the next note)',
    help: 'Each voice keeps the whole morph of the moment it was struck; turning shapes the next note. Fixes the other timing options.',
    values: { OFF: 'off', ON: 'on' },
  },
  mdf: {
    label: 'Multiplier, detune, feedback (MUL/DT/FB)',
    help: 'Glide: they blend with the knob. Jump with algorithm: they change with AL. Octave steps only: MUL moves by octaves; DT and FB glide.',
    values: {
      GLIDE: 'glide',
      JUMP_WITH_ALGORITHM: 'jump with algorithm',
      OCTAVE_STEPS: 'octave steps only (DT/FB glide)',
    },
  },
  velocity: {
    label: 'Velocity',
    help: 'A softer strike starts nearer scene A.',
    values: { OFF: 'off', ON: 'on' },
  },
}
export const OPTION_ROWS = [
  'zone',
  'al_switch',
  'keep',
  'mdf',
] as const satisfies readonly MorphField[]
export const STRUCTURE_HELP =
  'Structure: the algorithm, multiplier, detune and feedback, the parameters that cannot slide smoothly.'

export const valueNames = (f: MorphField): readonly string[] =>
  MORPH_OPTS_FIELDS[f].values
export const valueLabel = (f: MorphField, v: number): string =>
  (OPTION[f].values as Record<string, string>)[valueNames(f)[v]]

// a code as the settings menu reads it: its preset, or Custom with every option
export const morphOptsLabel = (code: number): string => {
  const p = presetOf(code)
  if (p) return PRESET_LABEL[p]
  return `${CUSTOM_LABEL}: ${FIELDS.map((f) => valueLabel(f, fieldOf(code, f))).join(', ')}`
}
