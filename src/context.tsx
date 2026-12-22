import React from 'react'
import { proxy, type Snapshot, subscribe, useSnapshot } from 'valtio'
import { deepClone } from 'valtio/utils'
import {
  unstable_enableOp,
  subscribe as vanillaSubscribe,
} from 'valtio/vanilla'
import {
  CHANNEL_PARAMS,
  COMMANDS_CHANNEL,
  MidiCommands,
  OPERATOR_PARAMS,
} from './enums'
import { defaultAt, userBankEntries } from './flasher/bank'
import { currentTarget } from './fwTargetStore'
import initialLibraryJson from './instruments.json'
import MidiIO from './midi-io'
import scenePresetsJson from './scenePresets.json'
import { NOT_OWNER, onTakeOver, ownsEditor } from './tab-owner'
import { EDITED_MARK, UserName } from './user-name'
import { askName } from './utils/askName'
import { type BankFile, placeBank } from './utils/bankFile'
import { type BindingPreset, bindingPresetPlan } from './utils/bindingPresets'
import {
  ALL_CATEGORIES,
  type Category,
  USER_CATEGORY,
} from './utils/categories'
import { initialSettings, ONE_VOICE_PER_STEP } from './utils/defaultSettings'
import { drivingAxis } from './utils/drivingAxis'
import { factoryState } from './utils/factoryReset'
import { followMessage } from './utils/follow'
import { SEQ_STEP_SLOTS } from './utils/fwProtocol.gen'
import { History } from './utils/history'
import {
  followUi,
  lastCell,
  lastSelected,
  restoreLastCell,
} from './utils/lastCell'
import {
  BINDING_IDS,
  CHANNEL_IDS,
  OPERATOR_IDS,
  SCENE_IDS,
} from './utils/moduleIds'
import { copyName, freeName, type Name, nameAmong } from './utils/names'
import {
  getParamBindingIndex,
  getParamMidiCc,
  isChannelParam,
  isOperatorParam,
  isSceneParam,
  isSettingParam,
} from './utils/paramsHelpers'
import { originPlacer, type PatchFile, placeOrigins } from './utils/patchFile'
import {
  blankPatch,
  bootFrom,
  CURRENT_VERSION,
  defaultBankIds,
  type FactoryEntry,
  factoryCategories,
  factoryLibrary,
  INIT_INSTRUMENT_ID,
  restoreState,
  withBankOf,
} from './utils/persist'
import { MAX_VOICES } from './utils/playModes.gen'
import { keepUnreadable } from './utils/rescue'
import { sameInstrument } from './utils/sameInstrument'
import {
  type PresetFile,
  presetChannels,
  presetPatch,
  presetProblems,
} from './utils/scenePresets'
import { placeInLibrary, type SharedScene } from './utils/shareLink'
import { readItem, STORAGE_KEY, writeItem } from './utils/storage'
import {
  bindingMessages,
  bindMessage,
  buildStateMessages,
  crcMessages,
  paramMessage,
  seqStepMessage,
  settingsMessages,
  unbindMessage,
} from './utils/syncMessages'

// valtio v2: subscribe ops are opt-in
unstable_enableOp()

const factoryJson = initialLibraryJson as unknown as FactoryEntry[]
const initialLibrary: Library = factoryLibrary(factoryJson)
const FACTORY_CATEGORIES = factoryCategories(factoryJson)
const PRESETS: PresetFile = scenePresetsJson
{
  const problems = presetProblems(PRESETS, initialLibrary)
  if (problems.length)
    throw new Error(`src/scenePresets.json: ${problems.join('; ')}`)
}

// USER for what the user made or imported; a factory entry's own, or none
export const categoryOf = (entry: Snapshot<LibraryEntry>): Category | null =>
  entry.system ? (FACTORY_CATEGORIES[entry.id] ?? null) : USER_CATEGORY
// the module's shipped dial; slot i plays it unless state.bank.overrides says otherwise
const DEFAULT_BANK_IDS: readonly string[] = defaultBankIds(initialLibrary)
const shippedAt = (slot: number) =>
  defaultAt(DEFAULT_BANK_IDS, slot, INIT_INSTRUMENT_ID)

const sendMidiCmd = (cmd: MidiCommands, val = 127) => {
  MidiIO.sendCC(COMMANDS_CHANNEL, cmd, val)
}

const emptySequence = () =>
  Array.from({ length: MAX_VOICES }).map((_) =>
    Array.from({ length: SEQ_STEP_SLOTS }).map((_) => 0),
  )

const initialInstrument = initialLibrary[INIT_INSTRUMENT_ID].instrument

const createPatch = (name: string) =>
  blankPatch(initialInstrument, crypto.randomUUID(), name)

const initialPatch = createPatch('Init')

const initialPatches = {
  [initialPatch.id]: initialPatch,
}

const initialState: State = {
  version: CURRENT_VERSION,
  bindings: [[], [], []],
  settings: initialSettings,
  library: initialLibrary,
  bank: { size: DEFAULT_BANK_IDS.length, overrides: {}, name: '', file: '' },
  patches: initialPatches,
  pid: initialPatch.id,
  selection: [{ sid: 0, cid: 0 } as ChannelRef],
  browserOn: false,
  browserCategory: ALL_CATEGORIES,
  browserType: 'instruments',
}

// false while a save this tab cannot read could not be kept aside: lastState is then never written over
let keptAside = true

const getInitialState = (): State => {
  const boot = bootFrom(
    readItem(STORAGE_KEY.lastState),
    initialLibrary,
    { settings: initialSettings },
    () => deepClone(initialState),
  )
  keptAside = boot.unreadable === null || keepUnreadable(boot.unreadable)
  if (boot.unreadable !== null)
    console.error('saved state not loaded:', boot.reason)
  if (boot.adjusted?.length)
    console.warn(
      `settings outside the module's range, loaded as the module stores them: ${boot.adjusted.join(', ')}`,
    )
  if (boot.renamed?.length)
    console.warn(
      `names outside the name rule, renamed: ${boot.renamed.join(', ')}`,
    )
  if (boot.dangling)
    console.warn(
      `${boot.dangling} references to a removed instrument: channels show as Init, bank slots play their factory instrument`,
    )
  return boot.state
}

const state = proxy(getInitialState())

subscribe(state, () => {
  if (keptAside) writeItem(STORAGE_KEY.lastState, JSON.stringify(state))
})

// a reload keeps Live and the cell it plays, the last one clicked
followUi.live = readItem(STORAGE_KEY.live) === '1'
lastCell.ref = restoreLastCell(readItem(STORAGE_KEY.lastCell), state.selection)
subscribe(lastCell, () => {
  writeItem(STORAGE_KEY.lastCell, JSON.stringify(lastCell.ref))
})

// the ops it makes are not edits: the module already holds what the last owner sent it
let adopting = false

onTakeOver(() => {
  if (readItem(STORAGE_KEY.lastState) !== JSON.stringify(state)) {
    const saved = getInitialState()
    adopting = true
    for (const k of Object.keys(state))
      if (!(k in saved)) Reflect.deleteProperty(state, k)
    Object.assign(state, saved)
    queueMicrotask(() => {
      adopting = false
    })
  }
  followUi.live = readItem(STORAGE_KEY.live) === '1'
  lastCell.ref = restoreLastCell(
    readItem(STORAGE_KEY.lastCell),
    state.selection,
  )
})

const syncInstrument = (
  sid: SceneId,
  cid: ChannelId,
  inst: Instrument,
  prevInst: Instrument | undefined,
) => {
  for (const id of CHANNEL_PARAMS) {
    if (inst[id] === prevInst?.[id]) continue
    sendMidiParam(id, sid, cid, 0, inst[id])
  }
  for (const oid of OPERATOR_IDS) {
    const operator = inst.operators[oid]
    const prevOperator = prevInst?.operators[oid]
    for (const id of OPERATOR_PARAMS) {
      if (operator[id] === prevOperator?.[id]) continue
      sendMidiParam(id, sid, cid, oid, operator[id])
    }
  }
}

vanillaSubscribe(state, (ops) => {
  if (adopting) return
  ops.forEach((op) => {
    const [type, oppath, value, prev] = op
    const path = oppath as string[]

    if (type !== 'set') {
      return
    }

    if (path[0] === 'settings') {
      if (path.length === 1) {
        for (const m of settingsMessages(prev as Settings, value as Settings))
          MidiIO.sendCC(...m)
      } else if (path[1] === 'sequence') {
        // the clear sequence is already handled
        if (path.length !== 4) return
        MidiIO.sendCC(
          ...seqStepMessage(Number(path[2]), Number(path[3]), prev === 0),
        )
      } else {
        const param = path[1] as SettingParam
        sendMidiParam(param, 0, 0, 0, value as number)
      }
    }

    if (path[0] === 'patches') {
      switch (path.length) {
        case 4:
          if (path[2] === 'routing') {
            const cid = Number(path[3]) as SceneId
            const newRouting = value as Routing
            if (newRouting !== prev) {
              sendMidiParam('lr', 0, cid, 0, newRouting)
            }
          }
          break
        case 5:
          if (path[4] === 'lfo') {
            // path[3] is the SCENE index — sending it as the channel routed
            // live lfo edits of scenes B/C/D onto scene A's CC map
            const sid = Number(path[3]) as SceneId
            if (value !== prev) {
              sendMidiParam('lfo', sid, 0, 0, value as number)
            }
          }
          break
        case 6:
          if (path[4] === 'channels') {
            const sid = Number(path[3]) as SceneId
            const cid = Number(path[5]) as ChannelId
            const channel = value as Instrument
            const prevChannel = prev as Instrument
            syncInstrument(sid, cid, channel, prevChannel)
          }
          break
        case 7:
          {
            const sid = Number(path[3]) as SceneId
            const cid = Number(path[5]) as ChannelId
            const id = path[6] as ChannelParam
            // non-midi fields (e.g. origin) also land here; the filter below
            // keeps them off the wire as garbage CCs
            if (CHANNEL_PARAMS.includes(id) && value !== prev) {
              sendMidiParam(id, sid, cid, 0, value as number)
            }
          }
          break
        case 9:
          {
            const sid = Number(path[3]) as SceneId
            const cid = Number(path[5]) as ChannelId
            const oid = Number(path[7]) as OperatorId
            const id = path[8] as OperatorParam
            if (OPERATOR_PARAMS.includes(id) && value !== prev) {
              sendMidiParam(id, sid, cid, oid, value as number)
            }
          }
          break
        default:
          break
      }
    }

    if (path[0] === 'pid') {
      // the ops are batched: a patch deleted right after leaving it is gone, so send it all
      const patch = state.patches[value as string]
      const prevPatch = state.patches[prev as string] as Patch | undefined
      for (const cid of CHANNEL_IDS) {
        if (patch.routing[cid] === prevPatch?.routing[cid]) continue
        sendMidiParam('lr', 0, cid, 0, patch.routing[cid])
      }
      for (const sid of SCENE_IDS) {
        const scene = patch.scenes[sid]
        const prevScene = prevPatch?.scenes[sid]
        if (scene.lfo !== prevScene?.lfo) {
          sendMidiParam('lfo', sid, 0, 0, scene.lfo)
        }
        for (const cid of CHANNEL_IDS) {
          const channel = scene.channels[cid]
          const prevChannel = prevScene?.channels[cid]
          syncInstrument(sid, cid, channel, prevChannel)
        }
      }
    }
  })
})

// Ctrl+Z history: the open patch and the library, recorded after each edit as one step
type Doc = { pid: string; patch: Patch; library: Library }
const takeDoc = (): Doc =>
  deepClone({
    pid: state.pid,
    patch: state.patches[state.pid],
    library: state.library,
  })
const docText = (d: Doc) => JSON.stringify([d.patch, d.library])

const edits = new History<Doc>()
const undoUi = proxy({ undo: 0, redo: 0 })
let baseline = takeDoc()
let baselineText = docText(baseline)
const rebase = (doc = takeDoc()) => {
  baseline = doc
  baselineText = docText(doc)
  undoUi.undo = edits.undoCount
  undoUi.redo = edits.redoCount
}

// a drag is one pointer press: its edits of one parameter make one step
let gesture = 0
if (typeof document !== 'undefined')
  for (const type of ['pointerdown', 'keydown'] as const)
    document.addEventListener(
      type,
      (e) => {
        if (!(e instanceof KeyboardEvent && e.repeat)) gesture++
      },
      true,
    )

// what the next edit is called in the Undid notice; one that never comes takes its name away
let nextLabel: string | null = null
const labelNextEdit = (what: string) => {
  nextLabel = what
  setTimeout(() => {
    if (nextLabel === what) nextLabel = null
  })
}

const OP_NAMES = ['op 1', 'op 2', 'op 3', 'op 4']
const labelOf = (path: (string | symbol)[]): string => {
  const [root, , , , , , field, oid, param] = path.map(String)
  if (root === 'library') return 'library'
  if (path.length === 9) return `${param} ${OP_NAMES[Number(oid)]}`
  if (path.length === 7) return field
  if (path.length === 6) return 'instrument'
  if (path.length === 5) return 'lfo'
  if (path.length === 4) return 'stereo'
  return String(path[2] ?? 'patch')
}

subscribe(state, (ops) => {
  const pid = baseline.pid
  const touched = ops.filter(
    ([, p]) =>
      p[0] === 'library' ||
      p[0] === 'pid' ||
      (p[0] === 'patches' && (p.length === 1 || p[1] === pid)),
  )
  if (!touched.length) return
  if (adopting || state.pid !== pid || !state.patches[pid]) {
    edits.clear()
    return rebase()
  }
  const now = takeDoc()
  if (docText(now) === baselineText) return
  const key = [...new Set(touched.map(([, p]) => p.join('/')))].join()
  edits.record(baseline, nextLabel ?? labelOf(touched[0][1]), key, gesture)
  nextLabel = null
  rebase(now)
})

// a library entry another patch or the bank still plays stays, even when the step goes before it
const usedOutside = (id: string) =>
  Object.values(state.bank.overrides).includes(id) ||
  Object.values(state.patches).some(
    (p) =>
      p.id !== state.pid &&
      p.scenes.some((s) => s.channels.some((c) => c.origin === id)),
  )

// cell by cell, as an edit: the MIDI sync sends what changed and the CRC still matches
const restoreDoc = (doc: Doc) => {
  const patch = state.patches[doc.pid]
  const same = (a: unknown, b: unknown) =>
    JSON.stringify(a) === JSON.stringify(b)
  for (const id of Object.keys(state.library))
    if (!(id in doc.library) && !usedOutside(id)) delete state.library[id]
  for (const [id, entry] of Object.entries(doc.library))
    if (!same(state.library[id], entry)) state.library[id] = deepClone(entry)
  patch.name = doc.patch.name
  doc.patch.routing.forEach((r, cid) => {
    if (patch.routing[cid] !== r) patch.routing[cid] = r
  })
  doc.patch.scenes.forEach((scene, sid) => {
    const target = patch.scenes[sid]
    if (target.lfo !== scene.lfo) target.lfo = scene.lfo
    scene.channels.forEach((ch, cid) => {
      if (!same(target.channels[cid], ch)) target.channels[cid] = deepClone(ch)
    })
  })
  rebase()
}

// the name of the step undone or redone; null when there is none
const undoEdit = (): string | null => {
  const step = edits.undo(baseline)
  if (step) restoreDoc(step.doc)
  return step?.label ?? null
}
const redoEdit = (): string | null => {
  const step = edits.redo(baseline)
  if (step) restoreDoc(step.doc)
  return step?.label ?? null
}

const toggleParamBinding = (id: Param, op: OperatorId) => {
  // return unchanged state if not binding
  if (state.bindingId === undefined) return

  const bi = getParamBindingIndex(id, op)

  // return unchanged state if not boundable
  if (bi === undefined) {
    return
  }
  // update bindings state

  for (const m of bindingMessages(state.bindings)) MidiIO.sendCC(...m)
  BINDING_IDS.forEach((mod) => {
    const binding = state.bindings[mod]
    const index = binding.indexOf(bi)
    if (index !== -1) {
      // remove the binding
      binding.splice(index, 1)
      MidiIO.sendCC(...unbindMessage(mod, bi))
    } else if (mod === state.bindingId) {
      // add the binding
      binding.push(bi)
      MidiIO.sendCC(...bindMessage(mod, bi))
    }
  })
}

const setParamValue = (
  id: Param,
  sid: SceneId,
  cid: ChannelId,
  op: OperatorId,
  value: number,
) => {
  const scene = state.patches[state.pid].scenes[sid]
  if (isSettingParam(id)) {
    state.settings[id] = value
  } else if (isSceneParam(id)) {
    scene[id] = value
  } else if (isChannelParam(id)) {
    scene.channels[cid][id] = value
  } else if (isOperatorParam(id)) {
    scene.channels[cid].operators[op][id] = value
  }
}

const updateParam = (id: Param, op: OperatorId, value: number) => {
  state.selection.forEach((s) => {
    setParamValue(id, s.sid, s.cid, op, value)
  })
}

const sendMidiParam = (
  id: Param,
  sid: SceneId,
  cid: ChannelId,
  op: OperatorId,
  val: number,
) => {
  MidiIO.sendCC(...paramMessage(id, sid, cid, op, val))
}

const bindAll = (modulator?: number) => {
  // clear all bindings first
  sendMidiCmd(MidiCommands.CLEAR_BINDINGS)
  // clear bindings state
  state.bindings = [[], [], []]

  // if this was a "clear bindings" only cmd, then return
  if (modulator === undefined) return

  const params: Param[] = ['lfo', 'al', 'fms', 'ams', 'fb']
  params.forEach((id) => {
    const bi = getParamBindingIndex(id, 0)
    // !== undefined: lfo's binding index is 0, which is falsy
    if (bi !== undefined) {
      state.bindings[modulator].push(bi)
    }
  })

  const opParams: Param[] = ['ar', 'd1', 'sl', 'd2', 'rr', 'tl', 'mul', 'det']
  opParams.forEach((id) => {
    for (const o of OPERATOR_IDS) {
      const bi = getParamBindingIndex(id, o)
      if (bi !== undefined) {
        state.bindings[modulator].push(bi)
      }
    }
  })

  for (const m of bindingMessages(state.bindings)) MidiIO.sendCC(...m)
}

// one axis lets go of everything it drives; the other axes keep theirs
const unbindAxis = (modulator: BindingId) => {
  for (const bi of state.bindings[modulator])
    MidiIO.sendCC(...unbindMessage(modulator, bi))
  state.bindings[modulator] = []
}

// a preset changes bindings and modes as hand edits would: the modes go out through state.settings
const applyBindingPreset = (preset: BindingPreset) => {
  const { mmx, mmy, mmz } = state.settings
  const plan = bindingPresetPlan(state.bindings, { mmx, mmy, mmz }, preset)
  state.bindingId = undefined
  for (const m of plan.bindingCcs) MidiIO.sendCC(...m)
  state.bindings = plan.bindings
  Object.assign(state.settings, plan.modes)
}

const syncMidi = () => {
  // the message list IS the protocol — see utils/syncMessages.ts, shared
  // with the wire-level tests against the firmware's native suite
  MidiIO.sendSync(buildStateMessages(state))
  // W is outside the CRC: Live parks it again, after the sync's receive channel
  if (followUi.live && MidiIO.getMidiOutName() !== null) {
    const { sid } = lastSelected(state.selection)
    MidiIO.sendCC(...followMessage(sid, state.settings.rc))
    followUi.sounding = sid
  }
  sendCrc32()
}

const resetOperator = (op: OperatorId) => {
  labelNextEdit(`reset ${OP_NAMES[op]}`)
  Object.entries(initialInstrument.operators[0]).forEach(([k, v]) => {
    updateParam(k as OperatorParam, op, v)
  })
}

// after the queue drains: a CRC taken while an edit waits would differ from what the module holds
const sendCrc32 = () =>
  MidiIO.sendWhenIdle(() => crcMessages(state, currentTarget().version))

// a save while edits are still queued would store a half-sent state
const saveState = async () => {
  state.bindingId = undefined
  await MidiIO.whenIdle()
  sendMidiCmd(MidiCommands.SAVE_STATE)
  await sendCrc32()
}

// the module's patches, settings and bindings back to a fresh EEPROM's, kept as a new editor
// patch; the calibration is not part of the sync, so it stays
const resetModuleToFactory = async (name: string) => {
  const next = factoryState(
    state,
    crypto.randomUUID(),
    freeName(
      Object.values(state.patches).map((p) => p.name),
      name,
    ),
  )
  state.settings = next.settings
  state.bindings = next.bindings
  state.pid = addPatch(next.patches[next.pid])
  for (const [ch, cc, val] of buildStateMessages(next))
    MidiIO.sendCC(ch, cc, val)
  await saveState()
}

// Captures the module's own resting levels (pitch, X/Y/Z, trimmer centres)
// into its EEPROM. Every unit rests at slightly different ADC counts and the
// compiled defaults only fit one of them, so an uncalibrated module plays
// sharp or flat by whatever its own offset is. Needs no telemetry, which
// matters because production firmware ships without it.
const clearSequence = () => {
  sendMidiCmd(MidiCommands.CLEAR_SEQ)
  state.settings.sequence = emptySequence()
}

const useBinding = (id: Param, op: OperatorId) => {
  const snap = useSnapshot(state)
  const bindingIndex = getParamBindingIndex(id, op)
  const mark =
    bindingIndex === undefined
      ? { blocked: false }
      : drivingAxis(snap.bindings, bindingIndex, snap.settings.pm)
  return {
    bindingIndex,
    mark,
    bindingId: snap.bindingId,
  }
}

const useParam = (id: Param, op: OperatorId) => {
  const snap = useSnapshot(state)

  let ccHint = 'mixed CCs'
  const target = lastSelected(snap.selection)
  if (snap.selection.length === 1) {
    const { sid, cid } = target
    const { ch, cc } = getParamMidiCc(id, sid, cid, op)
    ccHint = `CC ${ch}:${cc}`
  }

  const selectedChannels = snap.selection.map((s) => {
    return snap.patches[snap.pid].scenes[s.sid].channels[s.cid]
  })
  const targetChannel =
    snap.patches[snap.pid].scenes[target.sid].channels[target.cid]

  if (isSettingParam(id)) {
    const value = snap.settings[id]
    return { ccHint, value, mixed: false }
  } else if (isSceneParam(id)) {
    const value = snap.patches[state.pid].scenes[target.sid][id]
    const mixed = snap.selection.some(
      (s) => snap.patches[state.pid].scenes[s.sid][id] !== value,
    )
    return { ccHint, value, mixed }
  } else if (isChannelParam(id)) {
    const value = targetChannel[id]
    const mixed = selectedChannels.some((c) => c[id] !== value)
    return { ccHint, value, mixed }
  } else if (isOperatorParam(id)) {
    const value = targetChannel.operators[op][id]
    const mixed = selectedChannels.some((c) => c.operators[op][id] !== value)
    return { ccHint, value, mixed }
  } else {
    console.error('routing cant use useParam hook')
    return { ccHint: '', value: 0, mixed: false }
  }
}

// the patches' one way in, under a name no other patch has; returns its id
function addPatch(patch: Patch): string {
  const id = crypto.randomUUID()
  state.patches[id] = {
    ...patch,
    id,
    name: nameAmong(state.patches, patch.name),
  }
  return id
}

function renamePatch(pid: string, raw: string) {
  state.patches[pid].name = nameAmong(state.patches, raw, pid)
}

// the library's one way in: a name that breaks the rule throws, never lands as an entry
function addToLibrary(raw: string, inst?: Instrument) {
  const name = nameAmong(state.library, raw)
  const instrument = deepClone(inst ? inst : initialInstrument)
  const id = crypto.randomUUID()

  state.library[id] = {
    id,
    instrument,
    system: false,
    name,
  }

  return id
}

// ✎ everywhere: renames your own; a factory sound is never renamed, it becomes your copy
// (with `edits` when a cell holds them). Returns the id now named, undefined when cancelled.
function renameInstrument(id: string, edits?: Instrument): string | undefined {
  const entry = state.library[id]
  const taken = Object.values(state.library).map((e) => e.name)
  const name = askName(
    'Instrument name:',
    entry.system ? copyName(taken, entry.name) : entry.name,
  )
  if (!name) return undefined
  labelNextEdit(`rename ${entry.name}`)
  if (entry.system) return addToLibrary(name, edits ?? entry.instrument)
  entry.name = nameAmong(state.library, name, id)
  return id
}

function addSharedInstrument(
  name: string,
  inst: Instrument,
): { id: string; reused: boolean } {
  const place = placeInLibrary(Object.values(state.library), name, inst)
  return 'reuse' in place
    ? { id: place.reuse, reused: true }
    : { id: addToLibrary(place.name, inst), reused: false }
}

function isChannelDirty(ch: Snapshot<Channel>, lib: Snapshot<Library>) {
  return !sameInstrument(ch, lib[ch.origin].instrument)
}

const channelName = (ch: Snapshot<Channel>, lib: Snapshot<Library>) =>
  `${lib[ch.origin].name}${isChannelDirty(ch, lib) ? EDITED_MARK : ''}`

export const ChannelName = ({
  ch,
  lib,
}: {
  ch: Snapshot<Channel>
  lib: Snapshot<Library>
}) => <UserName name={lib[ch.origin].name} edited={isChannelDirty(ch, lib)} />

// unsaved edits in the cells are overwritten without asking: Ctrl+Z brings them back
const fillCells = (cells: CellSelection, sound: Channel, what: string) => {
  const scenes = state.patches[state.pid].scenes
  labelNextEdit(what)
  const copy = deepClone(sound)
  cells.forEach((s) => {
    scenes[s.sid].channels[s.cid] = deepClone(copy)
  })
}

const sceneLetter = (sid: number) => 'ABCD'[sid]

const sceneCells = (sid: number): ChannelRef[] =>
  state.patches[state.pid].scenes[sid].channels.map(
    (_, cid) => ({ sid, cid }) as ChannelRef,
  )

// the scene whose six cells are exactly the selection, as a double-click on its letter selects
const selectedScene = (sel: CellSelection): SceneId | null => {
  const { sid } = lastSelected(sel)
  return sel.length === CHANNEL_IDS.length &&
    CHANNEL_IDS.every((cid) => sel.some((s) => s.sid === sid && s.cid === cid))
    ? sid
    : null
}

const voiceCells = (cid: number): ChannelRef[] =>
  state.patches[state.pid].scenes.map((_, sid) => ({ sid, cid }) as ChannelRef)

const assignFromLibrary = (id: string) =>
  fillCells(
    state.selection,
    { ...deepClone(state.library[id].instrument), origin: id },
    state.library[id].name,
  )

const setBankSlot = (slot: number, id: string) => {
  if (id === shippedAt(slot)) delete state.bank.overrides[slot]
  else state.bank.overrides[slot] = id
  state.bank.file = ''
}

const setBankSize = (size: number) => {
  state.bank.size = size
  state.bank.file = ''
}

const resetBank = () => {
  state.bank = {
    size: DEFAULT_BANK_IDS.length,
    overrides: {},
    name: '',
    file: '',
  }
}

// each position's name and sound, for a bank file
const bankPositions = () =>
  userBankEntries(
    state.bank,
    DEFAULT_BANK_IDS,
    state.library,
    INIT_INSTRUMENT_ID,
  )

// the file's bank replaces this one; its sounds go into the library (reused when already there)
const loadBankFile = (file: BankFile, from: string): { added: string[] } => {
  const added: string[] = []
  const placed = placeBank(file, shippedAt, (name, instrument) => {
    const r = addSharedInstrument(name, deepClone(instrument))
    if (!r.reused) added.push(state.library[r.id].name)
    return r.id
  })
  state.bank = { ...placed, name: file.name, file: from }
  return { added }
}

const cellLabel = ({ sid, cid }: ChannelRef) => `${sceneLetter(sid)}${cid + 1}`

// one cell's sound, unsaved edits included, into another; false when both are the same cell
const copyCell = (from: ChannelRef, to: ChannelRef): boolean => {
  if (from.sid === to.sid && from.cid === to.cid) return false
  fillCells(
    [to],
    state.patches[state.pid].scenes[from.sid].channels[from.cid],
    `copy ${cellLabel(from)} to ${cellLabel(to)}`,
  )
  return true
}

const fillScene = (from: ChannelRef, sid: number) =>
  fillCells(
    sceneCells(sid).filter((s) => s.sid !== from.sid || s.cid !== from.cid),
    state.patches[state.pid].scenes[from.sid].channels[from.cid],
    `fill scene ${sceneLetter(sid)}`,
  )

// Ctrl+C / Ctrl+V between cells: the copy keeps unsaved edits
let copied: Channel | null = null

// the cell the 🔗 links: its name and the copy, for the clipboard link
const copySelected = (): { name: string; sound: Channel } | null => {
  if (!state.selection.length) return null
  const s = lastSelected(state.selection)
  copied = deepClone(state.patches[state.pid].scenes[s.sid].channels[s.cid])
  return { name: channelName(copied, state.library), sound: copied }
}

// how many cells took the copy; 0 = nothing copied yet
const pasteSelected = (): number => {
  const from = copied
  if (!from || !state.library[from.origin]) return 0
  fillCells(state.selection, from, 'paste')
  return state.selection.length
}

const assignFromChannel = (sid: number, cid: number) =>
  fillCells(
    state.selection,
    state.patches[state.pid].scenes[sid].channels[cid],
    `copy ${cellLabel({ sid, cid } as ChannelRef)}`,
  )

// restore a Save-Backup json: reject a wrong-version or malformed file (returns
// the reason), else persist it and reboot through the same localStorage path
// getInitialState uses, so the reload gets the version-check and settings backfill
// a patch file's patch, added under a free name and selected; its cells keep their sound
const importPatchFile = (
  file: PatchFile,
  nameAs: (taken: string[], name: string) => Name = freeName,
): { patch: string; added: string[] } => {
  const added: string[] = []
  const patch = placeOrigins(
    deepClone(file) as PatchFile,
    (id) => id in state.library,
    (name, inst) => {
      const r = addSharedInstrument(name, inst)
      if (!r.reused) added.push(state.library[r.id].name)
      return r.id
    },
  )
  const taken = Object.values(state.patches).map((p) => p.name)
  state.pid = addPatch({ ...patch, name: nameAs(taken, patch.name) })
  return { patch: state.patches[state.pid].name, added }
}

// lfo and each channel written apart: the MIDI sync reads a whole-scene write as routing
const writeScene = (pid: string, sid: SceneId, scene: Scene) => {
  const target = state.patches[pid].scenes[sid]
  target.lfo = scene.lfo
  for (const cid of CHANNEL_IDS)
    target.channels[cid] = deepClone(scene.channels[cid])
}

// scene `sid` of the open patch rewritten as one undoable step
const replaceScene = (sid: SceneId, next: () => Scene, what: string) => {
  labelNextEdit(what)
  writeScene(state.pid, sid, next())
}

// a shared scene over scene `sid` of the open patch
const pasteSharedScene = (
  shared: SharedScene,
  sid: SceneId,
): { added: string[] } => {
  const added: string[] = []
  replaceScene(
    sid,
    () => {
      const origin = originPlacer(
        shared.sources,
        (id) => id in state.library,
        (name, inst) => {
          const r = addSharedInstrument(name, deepClone(inst))
          if (!r.reused) added.push(state.library[r.id].name)
          return r.id
        },
      )
      return {
        lfo: shared.scene.lfo,
        channels: shared.scene.channels.map((c) => ({
          ...c,
          origin: origin(c.origin),
        })) as Scene['channels'],
      }
    },
    `paste into scene ${sceneLetter(sid)}`,
  )
  return { added }
}

// a scene preset's six instruments over the scene of the last selected cell, its LFO kept
const applyScenePreset = (name: string): SceneId => {
  const sid = lastSelected(state.selection).sid
  const scene = state.patches[state.pid].scenes[sid]
  replaceScene(
    sid,
    () => ({
      lfo: scene.lfo,
      channels: presetChannels(
        PRESETS,
        name,
        state.library,
      ) as Scene['channels'],
    }),
    name,
  )
  return sid
}

// a patch preset as a new patch, selected; the name asked, null when cancelled
const addPatchPreset = (preset: string): string | null => {
  const taken = Object.values(state.patches).map((p) => p.name)
  const name = askName('Patch name:', freeName(taken, preset))
  if (!name) return null
  const id = crypto.randomUUID()
  state.pid = addPatch(presetPatch(PRESETS, preset, state.library, id, name))
  return state.patches[state.pid].name
}

// only the sequence and its length: the play mode and everything else stay
const setSeqOneVoicePerStep = () => {
  ONE_VOICE_PER_STEP.sequence.forEach((row, v) => {
    row.forEach((on, step) => {
      if (state.settings.sequence[v][step] !== on)
        state.settings.sequence[v][step] = on
    })
  })
  state.settings.stp = ONE_VOICE_PER_STEP.stp
}

const loadBackup = (raw: string): string | null => {
  if (!ownsEditor()) return `Backup not loaded: ${NOT_OWNER}.`
  let parsed: unknown
  try {
    parsed = JSON.parse(raw)
  } catch {
    return 'Not a valid JSON file.'
  }
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    return 'Not an editor backup.'
  }
  const restored = restoreState(parsed, initialLibrary, {
    settings: initialSettings,
  })
  if (!restored.ok) return `Backup not loaded: ${restored.reason}.`
  const notes = [
    !restored.hasBank &&
      'This backup is from before the instrument bank: your current bank is kept.',
    restored.adjusted.length &&
      `Settings outside the module's range load as the module stores them: ${restored.adjusted.join(', ')}.`,
    restored.renamed.length &&
      `Names that are blank, too long or hold control characters load renamed: ${restored.renamed.join(', ')}.`,
    restored.dangling &&
      `${restored.dangling} references to an instrument that is not in it: those cells show Init, those bank slots play their factory instrument.`,
  ].filter(Boolean)
  if (
    !window.confirm(
      [
        'Replace the current editor state with this backup? Unsaved changes are lost.',
        ...notes,
      ].join('\n\n'),
    )
  ) {
    return null
  }
  // reload must immediately follow the write: the state subscribe rewrites
  // lastState on any mutation, which would clobber the backup before navigation
  writeItem(
    STORAGE_KEY.lastState,
    JSON.stringify(
      restored.hasBank ? parsed : withBankOf(restored.state, state),
    ),
  )
  window.location.reload()
  return null
}

export {
  addPatch,
  addPatchPreset,
  addSharedInstrument,
  addToLibrary,
  applyBindingPreset,
  applyScenePreset,
  assignFromChannel,
  assignFromLibrary,
  bankPositions,
  bindAll,
  channelName,
  clearSequence,
  copyCell,
  copySelected,
  createPatch,
  DEFAULT_BANK_IDS,
  fillScene,
  importPatchFile,
  isChannelDirty,
  labelNextEdit,
  loadBackup,
  loadBankFile,
  PRESETS,
  pasteSelected,
  pasteSharedScene,
  redoEdit,
  renameInstrument,
  renamePatch,
  resetBank,
  resetModuleToFactory,
  resetOperator,
  saveState,
  sceneCells,
  sceneLetter,
  selectedScene,
  sendCrc32,
  setBankSize,
  setBankSlot,
  setSeqOneVoicePerStep,
  shippedAt,
  state,
  syncMidi,
  toggleParamBinding,
  unbindAxis,
  undoEdit,
  undoUi,
  updateParam,
  useBinding,
  useParam,
  voiceCells,
}
