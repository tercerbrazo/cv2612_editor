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
  // the preset row's readout
  short: string
  help: string
  values: Record<ValueNames<F>, string>
}
const OFF_ON = { OFF: 'off', ON: 'on' }
export const OPTION: { [F in MorphField]: Option<F> } = {
  zone: {
    label: 'Pure zone around each scene',
    short: 'pure zone',
    help: 'How far each side of the A–D marks the scene sounds pure. None: the classic sweep, every position a blend.',
    values: { NONE: 'none', NARROW: 'narrow', WIDE: 'wide' },
  },
  al_switch: {
    label: 'Algorithm switch (AL, plus RS/AM)',
    short: 'algorithm',
    help: 'When the algorithm, RS and AM change. As you turn: halfway between two scenes. On the next note: a sounding note keeps its own.',
    values: { AS_YOU_TURN: 'as you turn', NEXT_NOTE: 'on the next note' },
  },
  keep: {
    label: 'Each note keeps its sound (knob affects the next note)',
    short: 'note keeps its sound',
    help: 'Each voice keeps the whole morph of the moment it was struck; turning shapes the next note. Fixes the two timing options, and lets the velocity push the morph.',
    values: OFF_ON,
  },
  velocity: {
    label: 'Velocity pushes the morph',
    short: 'velocity',
    help: 'The softer the strike, the nearer scene A the note starts on W.',
    values: OFF_ON,
  },
  mdf: {
    label: 'Multiplier, detune, feedback (MUL/DT/FB)',
    short: 'MUL/DT/FB',
    help: 'Glide: they blend with the knob. Jump with algorithm: they change with AL. Octave steps only: MUL moves by octaves; DT and FB glide.',
    values: {
      GLIDE: 'glide',
      JUMP_WITH_ALGORITHM: 'jump with algorithm',
      OCTAVE_STEPS: 'octave steps only (DT/FB glide)',
    },
  },
}
// the panel's rows, in order: one per field (test-morph-options checks)
export const OPTION_ROWS = [
  'zone',
  'al_switch',
  'keep',
  'velocity',
  'mdf',
] as const satisfies readonly MorphField[]
export const PRESET_ARIA = 'Morph preset'
export const ADVANCED_LABEL = 'Advanced'
export const STRUCTURE_HELP =
  'Structure: the algorithm, multiplier, detune and feedback, the parameters that cannot slide smoothly.'
// why a row is greyed: the option whose value fixes it
// a row another option fixes: what it does meanwhile, or what turns it on
export const setByText = (code: number, by: MorphField): string =>
  fieldOf(code, by)
    ? `Per note while “${OPTION[by].label}” is on.`
    : `Turn on “${OPTION[by].label}” to use this.`
// a fixed row's value as the readout and its menu show it
export const fixedValueLabel = (code: number, by: MorphField): string =>
  fieldOf(code, by) ? 'per note' : 'off'

export const valueNames = (f: MorphField): readonly string[] =>
  MORPH_OPTS_FIELDS[f].values
export const valueLabel = (f: MorphField, v: number): string =>
  (OPTION[f].values as Record<string, string>)[valueNames(f)[v]]

// the option that may fix each row: keep sets the timing rows when on, and velocity when off
const MASTER: Partial<Record<MorphField, MorphField>> = {
  al_switch: 'keep',
  mdf: 'keep',
  velocity: 'keep',
}
// f's master when every other playable value of f changes it at this code (the firmware's table decides)
export const fixedBy = (
  code: number,
  f: MorphField,
): MorphField | undefined => {
  const m = MASTER[f]
  if (!m) return undefined
  for (let v = 0; v < valueNames(f).length; v++) {
    const next = v === fieldOf(code, f) ? undefined : setField(code, f, v)
    if (next !== undefined && fieldOf(next, m) === fieldOf(code, m))
      return undefined
  }
  return m
}

// a code as the settings menu reads it: its preset, or Custom with every option
export const morphOptsLabel = (code: number): string => {
  const p = presetOf(code)
  if (p) return PRESET_LABEL[p]
  return `${CUSTOM_LABEL}: ${FIELDS.map((f) => valueLabel(f, fieldOf(code, f))).join(', ')}`
}
