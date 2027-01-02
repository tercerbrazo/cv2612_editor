import { proxy } from 'valtio'
import { subscribe } from 'valtio/vanilla'
import { currentTarget, fwTargetUi } from './fwTargetStore.ts'
import { ownsEditor, tabOwner } from './tab-owner.ts'
import { ccKnownBy } from './utils/fwFeatures.ts'
import { paceAfter } from './utils/pace.ts'
import { PEDAL_CC, PEDAL_DOWN_MIN } from './utils/playModes.gen.ts'
import { COMMANDS_CHANNEL } from './utils/settingsCC.ts'
import {
  loadMidiOutId,
  onSharedWrite,
  readItem,
  STORAGE_KEY,
  saveMidiOutId,
  writeItem,
} from './utils/storage.ts'

type SpeedPreset = 'turbo' | 'fast' | 'normal' | 'slow' | 'shitty'
const state: {
  ma?: MIDIAccess
  // the user's pick, saved: null never picked, '' Not Connected; midiOutId is it while connected
  chosenOutId: string | null
  midiOutId: string
  midiInId: string
  speedPreset: SpeedPreset
  accessError: string | null
} = {
  ma: undefined,
  chosenOutId: null,
  midiOutId: '',
  midiInId: '',
  speedPreset: 'normal',
  accessError: null,
}

// the Controller In that is no MIDI device: this computer's own keys
export const COMPUTER_KEYS = 'computer-keys'

const MINIMUM_THROTTLE = 10

const getInterval = () => {
  switch (state.speedPreset) {
    case 'turbo':
      return 1
    case 'fast':
      return 3
    case 'normal':
      return 8
    case 'slow':
      return 20
    case 'shitty':
      return 40
  }
}

type EventMap = {
  midiStateChanged: { outputs: MIDIOutput[] }
  midiOutProgress: { done: boolean }
  midiOutSelected: { id: string } // every view of the selection follows this
  midiInputs: { inputs: MIDIInput[]; selected: string }
  midiNote: { note: number; on: boolean }
  midiPedal: { down: boolean }
}

type Callback<T extends keyof EventMap> = (data: EventMap[T]) => void

const events: { [K in keyof EventMap]: Set<Callback<K>> } = {
  midiStateChanged: new Set(),
  midiOutProgress: new Set(),
  midiOutSelected: new Set(),
  midiInputs: new Set(),
  midiNote: new Set(),
  midiPedal: new Set(),
}

// events that describe state: a late subscriber gets the last one, the rest are moments
const STATE_EVENTS = new Set<keyof EventMap>([
  'midiStateChanged',
  'midiOutSelected',
  'midiInputs',
])
const last: Partial<EventMap> = {}

const pub = <T extends keyof EventMap>(event: T, data: EventMap[T]) => {
  if (STATE_EVENTS.has(event)) last[event] = data
  // a snapshot: a callback may unsubscribe while this loop runs
  for (const callback of [...events[event]]) callback(data)
}

// returns the unsubscribe function
const sub = <T extends keyof EventMap>(event: T, callback: Callback<T>) => {
  events[event].add(callback)
  const seen = last[event]
  if (seen !== undefined) callback(seen)
  return () => {
    events[event].delete(callback)
  }
}

// the one place the selection changes: a device that comes or goes and the pick are seen together
const selectOut = () => {
  const chosen = state.chosenOutId
  const id = chosen && state.ma?.outputs.get(chosen) ? chosen : ''
  if (id === state.midiOutId) return
  state.midiOutId = id
  pub('midiOutSelected', { id })
}

// the user's pick, Not Connected ('') included; a device unplugged meanwhile is picked again when back
const chooseMidiOut = (id: string) => {
  state.chosenOutId = id
  saveMidiOutId(id)
  selectOut()
}

const setSpeedPreset = (speedPreset: SpeedPreset) => {
  state.speedPreset = speedPreset
}

const refresh = () => {
  if (!state.ma) return

  const outputs = Array.from(state.ma.outputs.values())
  selectOut()
  pub('midiStateChanged', {
    outputs,
  })
  listen()
}

// note on/off and the sustain pedal from the chosen input, any channel; velocity 0 is a note off
const onMessage = (ev: MIDIMessageEvent) => {
  const [status, note, vel] = ev.data ?? []
  const kind = status & 0xf0
  if (kind === 0x90 || kind === 0x80)
    pub('midiNote', { note, on: kind === 0x90 && vel > 0 })
  else if (kind === 0xb0 && note === PEDAL_CC)
    pub('midiPedal', { down: vel >= PEDAL_DOWN_MIN })
}

let listening: MIDIInput | undefined
const listen = () => {
  const input = state.ma?.inputs.get(state.midiInId)
  if (input !== listening) {
    if (listening) listening.onmidimessage = null
    if (input) input.onmidimessage = onMessage
    listening = input
  }
  pub('midiInputs', {
    inputs: Array.from(state.ma?.inputs.values() ?? []),
    selected: input || state.midiInId === COMPUTER_KEYS ? state.midiInId : '',
  })
}

const setMidiInId = (id: string) => {
  state.midiInId = id
  writeItem(STORAGE_KEY.midiInId, id)
  listen()
}

const init = async () => {
  // the computer's keys play even where the browser has no MIDI
  state.midiInId = readItem(STORAGE_KEY.midiInId) ?? ''
  listen()
  try {
    const ma = await navigator.requestMIDIAccess()
    state.ma = ma
    ma.onstatechange = refresh
    // restore the last-picked output so a reload doesn't silently lose it —
    // telemetry can keep flowing and hide that stimuli have no output to send to
    state.chosenOutId = loadMidiOutId()
    state.accessError = null
    refresh()
  } catch (e) {
    // an empty output list must say why: denied, unsupported browser, no MIDI service
    state.accessError =
      e instanceof Error ? `${e.name}: ${e.message}` : String(e)
    pub('midiStateChanged', { outputs: [] })
  }
}

const getAccessError = (): string | null => state.accessError

// resolves once every queued CC has gone out: what the module holds then is what the editor sent
const whenIdle = (): Promise<void> =>
  new Promise((resolve) => {
    if (!outBusy()) return resolve()
    const off = sub('midiOutProgress', ({ done }) => {
      if (!done) return
      off()
      resolve()
    })
  })

// One line, one message per tick, each bound to the device it was meant for: a CC queued again
// moves to the back with its new value (an on/off command after a clear must not jump ahead of it)
const queue = new Map<string, { out: string; msg: number[] }>()
let pump: (() => void) | undefined
const outBusy = (): boolean => queue.size > 0
// a SYNC is in the queue until it drains
let syncQueued = false

// MIDI that never reached the module because the editor moved to another tab: `here` is what this
// tab could not send, `there` what the tab this one took over from could not
export type SendCut = { messages: number; sync: boolean }
export const sendCut = proxy<{ here: SendCut | null; there: SendCut | null }>({
  here: null,
  there: null,
})

// the one way a send is dropped for not owning the editor: counted and said, never silent
const cut = (messages: number, sync: boolean) => {
  const was = sendCut.here
  sendCut.here = {
    messages: (was?.messages ?? 0) + messages,
    sync: !!was?.sync || sync,
  }
}

// taken over: what is queued stays here, said in this tab and passed to the new owner
const dropQueue = () => {
  const n = queue.size
  const sync = syncQueued
  queue.clear()
  syncQueued = false
  pump?.()
  pump = undefined
  if (!n) return
  cut(n, sync)
  writeItem(STORAGE_KEY.sendCut, JSON.stringify({ messages: n, sync }))
  pub('midiOutProgress', { done: true })
}
subscribe(tabOwner, () => {
  if (tabOwner.owns === false) dropQueue()
})

// the tab that lost the editor says what it could not send; the owner offers it again
onSharedWrite(STORAGE_KEY.sendCut, (raw) => {
  if (!ownsEditor() || raw === null) return
  try {
    const { messages, sync } = JSON.parse(raw) as SendCut
    sendCut.there = { messages: Number(messages) || 0, sync: !!sync }
  } catch {
    // another build's value: nothing to offer
  }
})

const tick = () => {
  pump = undefined
  const head = queue.entries().next()
  if (head.done) return
  const [key, { out: id, msg }] = head.value
  queue.delete(key)
  if (outBusy()) pump = paceAfter(getInterval(), tick)
  else syncQueued = false
  try {
    const out = state.ma?.outputs.get(id)
    if (!ownsEditor()) cut(1, false)
    else if (out && out.state === 'connected') out.send(msg)
  } finally {
    pub('midiOutProgress', { done: !outBusy() })
  }
}

// to a device other than the selected one: Live lets go of the module it held before a switch
// false when that device is not there, or the target firmware does not know the CC: nothing queued
const sendCCTo = (
  id: string,
  channel: number,
  number: number,
  value: number,
): boolean => {
  if (!state.ma?.outputs.get(id)) return false
  if (!ownsEditor()) {
    if (tabOwner.owns === false) cut(1, false)
    return false
  }
  // commands on channel 16 differ by value, so a value is not a newer copy of another
  const key = `${id}-${channel}-${number}${channel === COMMANDS_CHANNEL ? `-${value}` : ''}`
  const msg = [0xb0 + channel, number, value]
  // a masked undefined or 128 would go out as a valid 0
  if (!isCC(channel, number, value)) throw new Error(`not a CC: ${msg}`)
  if (!ccKnownBy(currentTarget().version, channel, number)) {
    fwTargetUi.dropped++
    return false
  }
  queue.delete(key)
  queue.set(key, { out: id, msg })
  if (!pump) pump = paceAfter(MINIMUM_THROTTLE, tick)
  return true
}

const isByte = (v: number, max: number) =>
  Number.isInteger(v) && v >= 0 && v <= max
const isCC = (channel: number, number: number, value: number) =>
  isByte(channel, 0x0f) && isByte(number, 0x7f) && isByte(value, 0x7f)

const sendCC = (channel: number, number: number, value: number) =>
  sendCCTo(state.midiOutId, channel, number, value)

// the whole state: marked, so a take-over mid-way says a SYNC was cut short
const sendSync = (messages: [number, number, number][]) => {
  for (const [ch, cc, val] of messages) sendCC(ch, cc, val)
  if (outBusy()) syncQueued = true
}

// built once the queue is empty, for the device selected now: a VERIFY outlives a MIDI Out change
const sendWhenIdle = async (build: () => [number, number, number][]) => {
  const id = state.midiOutId
  await whenIdle()
  for (const [ch, cc, val] of build()) sendCCTo(id, ch, cc, val)
}

/*
 * Send a raw MIDI message (note on/off, pitch bend...) immediately,
 * bypassing the CC throttle queue — stimuli timing must not be affected
 * by pending CC traffic. Uses the same selected output as sendCC.
 */
const sendRaw = (msg: number[]) => {
  const midiOut = state.ma?.outputs.get(state.midiOutId)
  if (!midiOut || midiOut.state !== 'connected') return
  if (!ownsEditor()) {
    if (tabOwner.owns === false) cut(1, false)
    return
  }
  // same 7-bit cap as sendCC, status byte untouched
  midiOut.send(msg.map((b, i) => (i === 0 ? b : b & 0x7f)))
}

const getMidiOutId = (): string => state.midiOutId

const getOutputs = (): MIDIOutput[] =>
  state.ma ? Array.from(state.ma.outputs.values()) : []

// name of the currently selected output, or null if none/unavailable
const getMidiOutName = (): string | null => {
  if (!state.ma) return null
  return state.ma.outputs.get(state.midiOutId)?.name ?? null
}

// TODO: move this off module load
init()

export type { SpeedPreset }
export default {
  pub,
  sub,
  chooseMidiOut,
  setMidiInId,
  setSpeedPreset,
  sendCC,
  sendSync,
  sendCCTo,
  sendWhenIdle,
  sendRaw,
  whenIdle,
  outBusy,
  getMidiOutName,
  getMidiOutId,
  getOutputs,
  getAccessError,
  init,
}
