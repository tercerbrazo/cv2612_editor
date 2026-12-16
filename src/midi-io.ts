import { ownsEditor } from './tab-owner.ts'
import {
  loadMidiOutId,
  readItem,
  STORAGE_KEY,
  saveMidiOutId,
  writeItem,
} from './utils/storage.ts'

type SpeedPreset = 'turbo' | 'fast' | 'normal' | 'slow' | 'shitty'
const state: {
  ma?: MIDIAccess
  midiOutId: string
  midiInId: string
  speedPreset: SpeedPreset
  accessError: string | null
} = {
  ma: undefined,
  midiOutId: '',
  midiInId: '',
  speedPreset: 'normal',
  accessError: null,
}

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
}

type Callback<T extends keyof EventMap> = (data: EventMap[T]) => void

const events: { [K in keyof EventMap]: Set<Callback<K>> } = {
  midiStateChanged: new Set(),
  midiOutProgress: new Set(),
  midiOutSelected: new Set(),
  midiInputs: new Set(),
  midiNote: new Set(),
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

const setMidiOutId = (midiOutId: string) => {
  const changed = state.midiOutId !== midiOutId
  state.midiOutId = midiOutId
  if (changed) pub('midiOutSelected', { id: midiOutId })
  saveMidiOutId(midiOutId)
}

const setSpeedPreset = (speedPreset: SpeedPreset) => {
  state.speedPreset = speedPreset
}

const refresh = () => {
  if (!state.ma) return

  const outputs = Array.from(state.ma.outputs.values())

  pub('midiStateChanged', {
    outputs,
  })
  listen()
}

// note on/off from the chosen input, any channel; velocity 0 is a note off
const onMessage = (ev: MIDIMessageEvent) => {
  const [status, note, vel] = ev.data ?? []
  const kind = status & 0xf0
  if (kind === 0x90 || kind === 0x80)
    pub('midiNote', { note, on: kind === 0x90 && vel > 0 })
}

let listening: MIDIInput | undefined
const listen = () => {
  if (!state.ma) return
  const input = state.ma.inputs.get(state.midiInId)
  if (input !== listening) {
    if (listening) listening.onmidimessage = null
    if (input) input.onmidimessage = onMessage
    listening = input
  }
  pub('midiInputs', {
    inputs: Array.from(state.ma.inputs.values()),
    selected: input ? state.midiInId : '',
  })
}

const setMidiInId = (id: string) => {
  state.midiInId = id
  writeItem(STORAGE_KEY.midiInId, id)
  listen()
}

const init = async () => {
  try {
    const ma = await navigator.requestMIDIAccess()
    state.ma = ma
    ma.onstatechange = refresh
    // restore the last-picked output so a reload doesn't silently lose it —
    // telemetry can keep flowing and hide that stimuli have no output to send to
    const saved = loadMidiOutId()
    if (saved && ma.outputs.get(saved)) state.midiOutId = saved
    state.midiInId = readItem(STORAGE_KEY.midiInId) ?? ''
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
    if (pendingCount === 0) return resolve()
    const off = sub('midiOutProgress', ({ done }) => {
      if (!done) return
      off()
      resolve()
    })
  })

let pendingCount = 0
const messageQueue = new Map()

const sendCC = async (channel: number, number: number, value: number) => {
  if (!state.ma || !ownsEditor()) return
  if (!state.ma.outputs.get(state.midiOutId)) return

  // Create a unique key for each channel-number combination
  let key = `${channel}-${number}`
  if (channel === 15) {
    // but, on channel 15 we send commands, and different values arent just overridables
    key += `-${value}`
  }

  // If there's a pending message for the same channel-number, replace it
  if (messageQueue.has(key)) {
    clearTimeout(messageQueue.get(key))
    pendingCount--
  }

  // Create a new message and add it to the queue. Data bytes are hard-capped
  // to 7 bits: a value with the high bit set would be read as a status byte
  // and corrupt the whole stream downstream.
  const msg = [0xb0 + (channel & 0x0f), number & 0x7f, value & 0x7f]
  const timeoutId = setTimeout(
    async () => {
      // look up the output when the timer fires; the finally{} keeps a failed
      // send from wedging pendingCount
      try {
        const out = state.ma?.outputs.get(state.midiOutId)
        if (out && out.state === 'connected' && ownsEditor()) out.send(msg)
      } finally {
        messageQueue.delete(key)
        pendingCount--
        pub('midiOutProgress', { done: pendingCount === 0 })
      }
    },
    getInterval() * pendingCount + MINIMUM_THROTTLE,
  )

  messageQueue.set(key, timeoutId)
  pendingCount++
}

/*
 * Send a raw MIDI message (note on/off, pitch bend...) immediately,
 * bypassing the CC throttle queue — stimuli timing must not be affected
 * by pending CC traffic. Uses the same selected output as sendCC.
 */
const sendRaw = (msg: number[]) => sendRawTo(state.midiOutId, msg)

// a device other than the selected one: the module that was on it before a switch
const sendRawTo = (id: string, msg: number[]) => {
  if (!ownsEditor()) return
  const midiOut = state.ma?.outputs.get(id)
  if (!midiOut || midiOut.state !== 'connected') return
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
  setMidiOutId,
  setMidiInId,
  setSpeedPreset,
  sendCC,
  sendRaw,
  sendRawTo,
  whenIdle,
  getMidiOutName,
  getMidiOutId,
  getOutputs,
  getAccessError,
  init,
}
