// Binding presets: X/Y/Z bindings and modes in one go, with the commands every firmware knows.
import { SLOT_OF_OP } from '../audio/ym2612.js'
import { ccSource, type Since, sinceOf } from './fwFeatures.ts'
import { MOD_MODE_NAMES } from './modModes.ts'
import { BINDING_IDS } from './moduleIds.ts'
import { getParamBindingIndex } from './paramsHelpers.ts'
import {
  bindMessage,
  type CcMessage,
  clearBindingsMessage,
  settingMessage,
  unbindMessage,
} from './syncMessages.ts'

const mode = (name: (typeof MOD_MODE_NAMES)[number]) =>
  MOD_MODE_NAMES.indexOf(name)
const OVERRIDE = mode('OVERRIDE')
const MORPH = mode('MORPH')

type Slot = 1 | 2 | 3 | 4
type Target = readonly [Param, ...Slot[]]
type AxisPreset = { targets: readonly Target[]; mode: number }
export type BindingPreset = {
  name: string
  hint: string
  // a kit replaces X, Y and Z whole; a block only the axes it names
  kit: boolean
  axes: Partial<Record<'x' | 'y' | 'z', AxisPreset>>
}

const ALL: Slot[] = [1, 3, 2, 4]
export const BINDING_PRESETS: readonly BindingPreset[] = [
  {
    name: 'Plaits FM',
    hint: 'X: S1 level (FM index) · Y: S1 ratio · Z: feedback. All OVERRIDE: works with any patch; turn X’s trimmer negative so +V brightens.',
    kit: true,
    axes: {
      x: { targets: [['tl', 1]], mode: OVERRIDE },
      y: { targets: [['mul', 1]], mode: OVERRIDE },
      z: { targets: [['fb']], mode: OVERRIDE },
    },
  },
  {
    name: 'Performer',
    hint: 'X: S1+S3 level (brightness) · Y: LFO speed + FM depth (vibrato) · Z: decays and release, pad to pluck. All OVERRIDE.',
    kit: true,
    axes: {
      x: { targets: [['tl', 1, 3]], mode: OVERRIDE },
      y: { targets: [['lfo'], ['fms']], mode: OVERRIDE },
      z: {
        targets: [
          ['d1', ...ALL],
          ['d2', ...ALL],
          ['rr', ...ALL],
        ],
        mode: OVERRIDE,
      },
    },
  },
  {
    name: 'Double morph',
    hint: 'X: envelopes · Y: ratios and detune · Z: S1+S3 level. All MORPH: each axis sweeps its family from scene A to D; needs scenes that differ.',
    kit: true,
    axes: {
      x: {
        targets: [
          ['ar', ...ALL],
          ['d1', ...ALL],
          ['sl', ...ALL],
          ['d2', ...ALL],
          ['rr', ...ALL],
        ],
        mode: MORPH,
      },
      y: {
        targets: [
          ['mul', ...ALL],
          ['det', ...ALL],
        ],
        mode: MORPH,
      },
      z: { targets: [['tl', 1, 3]], mode: MORPH },
    },
  },
  {
    name: 'Chords',
    hint: 'X: S1 level + feedback, MORPH. Y and Z free for DUO/TRIO/CHORD intervals.',
    kit: true,
    axes: { x: { targets: [['tl', 1], ['fb']], mode: MORPH } },
  },
  {
    name: 'Carrier mix',
    hint: 'X only: S2 and S4 level, MORPH. Crossfades two carriers (algorithms 4-7) between scenes A and D.',
    kit: false,
    axes: { x: { targets: [['tl', 2, 4]], mode: MORPH } },
  },
  {
    name: 'Modulator ratio',
    hint: 'Z only: S1 ratio, OVERRIDE. 16 harmonic steps.',
    kit: false,
    axes: { z: { targets: [['mul', 1]], mode: OVERRIDE } },
  },
  {
    name: 'Growl',
    hint: 'Z only: LFO speed + AM depth, OVERRIDE. Tremolo to AM; only heard if the patch has AM on in its operators.',
    kit: false,
    axes: { z: { targets: [['lfo'], ['ams']], mode: OVERRIDE } },
  },
]

const AXIS_KEYS = ['x', 'y', 'z'] as const
const MODE_PARAMS = ['mmx', 'mmy', 'mmz'] as const satisfies SettingParam[]
type ModeParam = (typeof MODE_PARAMS)[number]

const indexesOf = (axis: AxisPreset): number[] =>
  axis.targets.flatMap(([id, ...slots]) =>
    (slots.length ? slots : [SLOT_OF_OP[0] as Slot]).map((slot) => {
      const bi = getParamBindingIndex(
        id,
        SLOT_OF_OP.indexOf(slot) as OperatorId,
      )
      if (bi === undefined) throw new Error(`${id} can't be bound`)
      return bi
    }),
  )

export type BindingPresetPlan = {
  bindings: State['bindings']
  modes: Partial<Record<ModeParam, number>>
  // binds first, then the modes that change: what the wire carries
  bindingCcs: CcMessage[]
  modeCcs: CcMessage[]
  messages: CcMessage[]
}

export function bindingPresetPlan(
  bindings: readonly (readonly number[])[],
  modesNow: Readonly<Record<ModeParam, number>>,
  preset: BindingPreset,
): BindingPresetPlan {
  const wanted = BINDING_IDS.map((b) => {
    const axis = preset.axes[AXIS_KEYS[b]]
    return axis ? indexesOf(axis) : null
  })
  const bindingCcs: CcMessage[] = []
  let next: State['bindings']
  if (preset.kit) {
    bindingCcs.push(clearBindingsMessage())
    next = [wanted[0] ?? [], wanted[1] ?? [], wanted[2] ?? []]
  } else {
    // its own axes let go first, then the others give up what it takes
    const taken = new Set(wanted.flatMap((w) => w ?? []))
    const drops = (b: BindingId) =>
      bindings[b].filter((bi) => wanted[b] !== null || taken.has(bi))
    const order = [...BINDING_IDS].sort(
      (a, b) => Number(wanted[b] !== null) - Number(wanted[a] !== null),
    )
    for (const b of order)
      for (const bi of drops(b)) bindingCcs.push(unbindMessage(b, bi))
    const kept = (b: BindingId) =>
      wanted[b] ?? bindings[b].filter((bi) => !taken.has(bi))
    next = [kept(0), kept(1), kept(2)]
  }
  for (const b of BINDING_IDS)
    if (wanted[b]) for (const bi of next[b]) bindingCcs.push(bindMessage(b, bi))
  const modes: BindingPresetPlan['modes'] = {}
  for (const b of BINDING_IDS) {
    const axis = preset.axes[AXIS_KEYS[b]]
    if (axis) modes[MODE_PARAMS[b]] = axis.mode
  }
  const modeCcs = MODE_PARAMS.filter(
    (id) => modes[id] !== undefined && modes[id] !== modesNow[id],
  ).map((id) => settingMessage(id, modes[id] as number))
  return {
    bindings: next,
    modes,
    bindingCcs,
    modeCcs,
    messages: [...bindingCcs, ...modeCcs],
  }
}

// what a module must know for the menu to be live: every kind of CC a preset can send
export const BINDING_PRESETS_SINCE: readonly Since[] = [
  ...new Set(
    BINDING_PRESETS.flatMap((p) =>
      bindingPresetPlan(
        [[], [], []],
        { mmx: -1, mmy: -1, mmz: -1 },
        p,
      ).messages.map(([ch, cc]) => sinceOf(ccSource(ch, cc))),
    ),
  ),
]
