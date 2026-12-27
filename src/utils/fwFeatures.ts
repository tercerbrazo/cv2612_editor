// The first firmware release that understands each thing the editor sends: the one table the gate reads.
// Checked against cv2612_fw's tags by scripts/test-fw-gate.mjs (fixtures/fw-protocol-history.json).
import { MidiCommands, SettingParamEnum } from '../enums.ts'
import {
  ALL_NOTES_OFF_CC,
  ALL_SOUND_OFF_CC,
  CHANNELS_COUNT,
  DEFAULT_SETTINGS,
  GLOBAL_LFO_CC,
  MOD_X_CC,
  MOD_Y_CC,
  MOD_Z_CC,
  OPERATORS_COUNT,
  PATCHES_COUNT,
} from './fwProtocol.gen.ts'
import { MOD_W_CC } from './morphScenes.gen.ts'
import {
  getParamMidiCc,
  isChannelParam,
  isOperatorParam,
  isSceneParam,
  isSettingParam,
} from './paramsHelpers.ts'

const isCellParam = (id: Param) => isChannelParam(id) || isOperatorParam(id)

import { PEDAL_CC } from './playModes.gen.ts'
import { COMMANDS_CHANNEL } from './settingsCC.ts'

export type FwVersion = `v${number}.${number}`
// in firmware main, in no release yet: off for every target until a release names it
export type Since = FwVersion | 'next'
// unreleased builds, which know everything here: 'main' (bench, admin only), 'next' (the catalog's test build)
export const UNRELEASED_TARGETS = ['main', 'next'] as const
export type UnreleasedTarget = (typeof UNRELEASED_TARGETS)[number]
export type TargetVersion = FwVersion | UnreleasedTarget
export const isUnreleasedTarget = (v: unknown): v is UnreleasedTarget =>
  (UNRELEASED_TARGETS as readonly unknown[]).includes(v)

// the first release; a module whose image carries no version stamp is taken as this one
export const FW_FIRST: FwVersion = 'v2.0'

export const PARAM_SINCE = {
  pm: 'v2.0',
  lb: 'v2.0',
  tr: 'v2.0',
  tu: 'v2.0',
  rc: 'v2.0',
  stp: 'v2.0',
  portamento: 'v2.0',
  vs: 'v2.0',
  pbu: 'v2.0',
  pbd: 'v2.0',
  mmx: 'v2.0',
  mmy: 'v2.0',
  mmz: 'v2.0',
  qz: 'v2.0',
  sp: 'v2.7',
  mopt: 'next',
  lr: 'v2.0',
  lfo: 'v2.0',
  al: 'v2.0',
  fb: 'v2.0',
  ams: 'v2.0',
  fms: 'v2.0',
  ar: 'v2.0',
  d1: 'v2.0',
  sl: 'v2.0',
  d2: 'v2.0',
  rr: 'v2.0',
  tl: 'v2.0',
  mul: 'v2.0',
  det: 'v2.0',
  rs: 'v2.0',
  am: 'v2.0',
} as const satisfies Record<Param, Since>

export const COMMAND_SINCE = {
  BIND_X: 'v2.0',
  BIND_Y: 'v2.0',
  BIND_Z: 'v2.0',
  SET_SEQ_STEP_ON: 'v2.0',
  SET_SEQ_STEP_OFF: 'v2.0',
  SAVE_STATE: 'v2.0',
  CLEAR_SEQ: 'v2.0',
  CLEAR_BINDINGS: 'v2.0',
  SET_CALIBRATION_STEP: 'v2.0',
  TOGGLE_DEBUG: 'v2.0',
  SEND_CRC32_CHUNK: 'v2.0',
  RELEASE_W: 'v2.5',
} as const satisfies Record<keyof typeof MidiCommands, Since>

// CCs played rather than edited, on any channel the module listens on
export const PERFORMANCE_SINCE = {
  MOD_W_CC: [MOD_W_CC, 'v2.0'],
  MOD_X_CC: [MOD_X_CC, 'v2.0'],
  MOD_Y_CC: [MOD_Y_CC, 'v2.0'],
  MOD_Z_CC: [MOD_Z_CC, 'v2.0'],
  GLOBAL_LFO_CC: [GLOBAL_LFO_CC, 'v2.0'],
  PEDAL_CC: [PEDAL_CC, 'v2.0'],
  ALL_SOUND_OFF_CC: [ALL_SOUND_OFF_CC, 'v2.0'],
  ALL_NOTES_OFF_CC: [ALL_NOTES_OFF_CC, 'v2.0'],
  // no generated constant yet: test-fw-gate pins each number to the firmware source
  RESET_ALL_CONTROLLERS_CC: [121, 'next'],
  LOCAL_CONTROL_CC: [122, 'next'],
  OMNI_OFF_CC: [124, 'next'],
  OMNI_ON_CC: [125, 'next'],
  MONO_ON_CC: [126, 'next'],
  POLY_ON_CC: [127, 'next'],
} as const satisfies Record<string, readonly [number, Since]>

const VERSION_RE = /^v(\d+)\.(\d+)$/
const versionOrder = (v: FwVersion): number => {
  const m = VERSION_RE.exec(v)
  if (!m) throw new Error(`not a firmware version: ${v}`)
  return Number(m[1]) * 1000 + Number(m[2])
}

export const knows = (target: TargetVersion, since: Since): boolean =>
  isUnreleasedTarget(target) ||
  (since !== 'next' && versionOrder(since) <= versionOrder(target))

export type CcSource =
  | { kind: 'param'; id: Param }
  | { kind: 'command'; name: keyof typeof MidiCommands }
  | { kind: 'performance'; name: keyof typeof PERFORMANCE_SINCE }

const key = (ch: number, cc: number) => ch * 128 + cc
const PATCH_CCS = new Map<number, Param>()
const range = (n: number) => Array.from({ length: n }, (_, i) => i)
for (const id of Object.keys(PARAM_SINCE) as Param[]) {
  // the cells a parameter has: settings one, lfo per scene, routing per channel, operators per op
  const sids = isSceneParam(id) || isCellParam(id) ? range(PATCHES_COUNT) : [0]
  const cids =
    isSettingParam(id) || isSceneParam(id) ? [0] : range(CHANNELS_COUNT)
  const ops = isOperatorParam(id) ? range(OPERATORS_COUNT) : [0]
  for (const sid of sids)
    for (const cid of cids)
      for (const op of ops) {
        const { ch, cc } = getParamMidiCc(
          id,
          sid as SceneId,
          cid as ChannelId,
          op as OperatorId,
        )
        const was = PATCH_CCS.get(key(ch, cc))
        if (was !== undefined && was !== id)
          throw new Error(`CC ${ch}:${cc} is both ${was} and ${id}`)
        PATCH_CCS.set(key(ch, cc), id)
      }
}
const COMMAND_BY_CC = new Map(
  (Object.keys(COMMAND_SINCE) as (keyof typeof MidiCommands)[]).map((n) => [
    MidiCommands[n] as number,
    n,
  ]),
)
const PERFORMANCE_BY_CC = new Map(
  (Object.keys(PERFORMANCE_SINCE) as (keyof typeof PERFORMANCE_SINCE)[]).map(
    (n) => [PERFORMANCE_SINCE[n][0] as number, n],
  ),
)

// what a CC on the wire is to the firmware; a CC in no table throws, never goes out unclassified
export function ccSource(ch: number, cc: number): CcSource {
  const id = PATCH_CCS.get(key(ch, cc))
  if (id !== undefined) return { kind: 'param', id }
  if (ch === COMMANDS_CHANNEL) {
    const name = COMMAND_BY_CC.get(cc)
    if (name !== undefined) return { kind: 'command', name }
  }
  const name = PERFORMANCE_BY_CC.get(cc)
  if (name !== undefined) return { kind: 'performance', name }
  throw new Error(
    `CC ${ch}:${cc} is in no firmware table (fwFeatures.ts): tag it with the release that knows it`,
  )
}

export const sinceOf = (s: CcSource): Since =>
  s.kind === 'param'
    ? PARAM_SINCE[s.id]
    : s.kind === 'command'
      ? COMMAND_SINCE[s.name]
      : PERFORMANCE_SINCE[s.name][1]

export const ccKnownBy = (target: TargetVersion, ch: number, cc: number) =>
  knows(target, sinceOf(ccSource(ch, cc)))

const SETTING_KEYS = Object.keys(
  SettingParamEnum,
) as (keyof typeof SettingParamEnum)[]

// the settings as a target that lacks some hashes them: each unknown one at the firmware default
export function settingsAsKnownBy<S extends Record<SettingParam, number>>(
  target: TargetVersion,
  settings: S,
): S {
  const out = { ...settings }
  for (const k of SETTING_KEYS) {
    const id = SettingParamEnum[k]
    if (!knows(target, PARAM_SINCE[id]))
      out[id] = DEFAULT_SETTINGS[k] as S[typeof id]
  }
  return out
}
