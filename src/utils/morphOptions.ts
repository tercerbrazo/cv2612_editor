// The morph options byte (settings CC MORPH_OPTIONS): fields, validity and presets come from the firmware
// (morphOptions.gen.ts); this file only names them for the panel.
import type { Lang } from './lang.ts'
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

// every string the morph menu shows, in both languages; a missing one does not compile
export type UiText = Record<Lang, string>

export const PRESET_LABEL: Record<PresetId, UiText> = {
  sweep: { en: 'Sweep (classic)', es: 'Barrido (clásico)' },
  'scenes-jump': {
    en: 'Scenes, structure jumps halfway',
    es: 'Escenas, la estructura salta en el medio',
  },
  'glide-alg-note': {
    en: 'Glide, algorithm per note',
    es: 'Gradual, algoritmo por nota',
  },
  'glide-struct-note': {
    en: 'Glide, structure per note',
    es: 'Gradual, estructura por nota',
  },
}
export const presetOf = (code: number): PresetId | undefined =>
  MORPH_PRESETS.find((p) => p.code === code)?.id

type Option<F extends MorphField> = {
  label: UiText
  help: UiText
  values: Record<ValueNames<F>, UiText>
}
const OFF_ON = {
  OFF: { en: 'off', es: 'apagado' },
  ON: { en: 'on', es: 'encendido' },
}
export const OPTION: { [F in MorphField]: Option<F> } = {
  zone: {
    label: {
      en: 'Pure zone around each scene',
      es: 'Zona pura alrededor de cada escena',
    },
    help: {
      en: 'How far each side of the A–D marks the scene sounds pure. None: the classic sweep, every position a blend.',
      es: 'Cuánto suena pura la escena a cada lado de las marcas A–D. Ninguna: el barrido clásico, cada posición es una mezcla.',
    },
    values: {
      NONE: { en: 'none', es: 'ninguna' },
      NARROW: { en: 'narrow', es: 'angosta' },
      WIDE: { en: 'wide', es: 'ancha' },
    },
  },
  al_switch: {
    label: {
      en: 'Algorithm switch (AL, plus RS/AM)',
      es: 'Cambio de algoritmo (AL, con RS/AM)',
    },
    help: {
      en: 'When the algorithm, RS and AM change: as you turn, halfway between scenes, or on the next note (a sounding note keeps its own).',
      es: 'Cuándo cambian el algoritmo, RS y AM: mientras girás, en el medio entre dos escenas, o en la nota siguiente (una nota que suena conserva el suyo).',
    },
    values: {
      AS_YOU_TURN: { en: 'as you turn', es: 'mientras girás' },
      NEXT_NOTE: { en: 'on the next note', es: 'en la nota siguiente' },
    },
  },
  keep: {
    label: {
      en: 'Each note keeps its sound (knob affects the next note)',
      es: 'Cada nota conserva su sonido (la perilla afecta la nota siguiente)',
    },
    help: {
      en: 'Each voice keeps the whole morph of the moment it was struck; turning shapes the next note. Fixes the two timing options, and lets the velocity push the morph.',
      es: 'Cada voz conserva todo el morph del momento en que se tocó; girar da forma a la nota siguiente. Fija las dos opciones de cuándo cambia, y deja que la velocity empuje el morph.',
    },
    values: OFF_ON,
  },
  velocity: {
    label: {
      en: 'Velocity pushes the morph',
      es: 'La velocity empuja el morph',
    },
    help: {
      en: 'The softer the strike, the nearer scene A the note starts on W.',
      es: 'Cuanto más suave el golpe, más cerca de la escena A arranca la nota en W.',
    },
    values: OFF_ON,
  },
  mdf: {
    label: {
      en: 'Multiplier, detune, feedback (MUL/DT/FB)',
      es: 'Multiplicador, desafinación, feedback (MUL/DT/FB)',
    },
    help: {
      en: 'Glide: they blend with the knob. Jump with algorithm: they change with AL. Octave steps only: MUL moves by octaves; DT and FB glide.',
      es: 'Gradual: se mezclan con la perilla. Salta con el algoritmo: cambian con AL. Sólo por octavas: MUL se mueve por octavas; DT y FB se deslizan.',
    },
    values: {
      GLIDE: { en: 'glide', es: 'gradual' },
      JUMP_WITH_ALGORITHM: {
        en: 'jump with algorithm',
        es: 'salta con el algoritmo',
      },
      OCTAVE_STEPS: {
        en: 'octave steps only (DT/FB glide)',
        es: 'sólo por octavas (DT/FB se deslizan)',
      },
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

export const MENU_TEXT = {
  custom: { en: 'Custom', es: 'Personalizado' },
  preset: { en: 'Morph preset', es: 'Preset de morph' },
  advanced: { en: 'Advanced', es: 'Avanzado' },
  structure: {
    en: 'Structure: the algorithm, multiplier, detune and feedback, the parameters that cannot slide smoothly.',
    es: 'Estructura: el algoritmo, el multiplicador, la desafinación y el feedback, lo que no puede deslizarse.',
  },
} as const satisfies Record<string, UiText>
// why a row is greyed: the option whose value fixes it
export const setByText = (by: MorphField): UiText => ({
  en: `Set by “${OPTION[by].label.en}”.`,
  es: `Lo fija «${OPTION[by].label.es}».`,
})

// every bilingual string of the menu, walked so none is skipped: the i18n tests check each one
const leaves = (x: unknown): UiText[] =>
  typeof x === 'object' && x !== null && 'en' in x && 'es' in x
    ? [x as UiText]
    : typeof x === 'object' && x !== null
      ? Object.values(x).flatMap(leaves)
      : []
export const MORPH_UI_TEXT: readonly UiText[] = leaves({
  PRESET_LABEL,
  OPTION,
  MENU_TEXT,
  setBy: setByText('keep'),
})
// what a label reads in Spanish when the editor itself translates it
export const UI_ES: ReadonlyMap<string, string> = new Map(
  MORPH_UI_TEXT.map((t) => [t.en, t.es]),
)

export const valueNames = (f: MorphField): readonly string[] =>
  MORPH_OPTS_FIELDS[f].values
export const valueLabel = (f: MorphField, v: number): UiText =>
  (OPTION[f].values as Record<string, UiText>)[valueNames(f)[v]]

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
export const morphOptsLabel = (code: number, lang: Lang): string => {
  const p = presetOf(code)
  if (p) return PRESET_LABEL[p][lang]
  return `${MENU_TEXT.custom[lang]}: ${FIELDS.map((f) => valueLabel(f, fieldOf(code, f))[lang]).join(', ')}`
}
