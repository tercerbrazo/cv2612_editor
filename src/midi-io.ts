type SpeedPreset = 'turbo' | 'fast' | 'normal' | 'slow' | 'shitty'
const state: {
  ma?: MIDIAccess
  midiOutId: string
  speedPreset: SpeedPreset
  accessError: string | null
} = {
  ma: undefined,
  midiOutId: '',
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
}

type Callback<T extends keyof EventMap> = (data: EventMap[T]) => void

const events: Record<string, Callback<any>[]> = {}

const pub = <T extends keyof EventMap>(event: T, data: EventMap[T]) => {
  if (!events[event]) return
  events[event].forEach((callback) => callback(data))
}

const sub = <T extends keyof EventMap>(event: T, callback: Callback<T>) => {
  if (!events[event]) events[event] = []
  events[event].push(callback)

  // Return an unsubscribe function
  const unsubscribe = () => {
    if (events[event]) {
      events[event] = events[event].filter((e) => e !== callback)
    }
  }

  return unsubscribe
}

const setMidiOutId = (midiOutId: string) => {
  const changed = state.midiOutId !== midiOutId
  state.midiOutId = midiOutId
  if (changed) pub('midiOutSelected', { id: midiOutId })
  try {
    localStorage.setItem('midiOutId', midiOutId)
  } catch {
    // private window / storage blocked: selection just won't survive a reload
  }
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
}

const init = async () => {
  try {
    const ma = await navigator.requestMIDIAccess()
    state.ma = ma
    ma.onstatechange = refresh
    // restore the last-picked output so a reload doesn't silently lose it —
    // telemetry can keep flowing and hide that stimuli have no output to send to
    try {
      const saved = localStorage.getItem('midiOutId')
      if (saved && ma.outputs.get(saved)) state.midiOutId = saved
    } catch {
      // storage blocked
    }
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

let pendingCount = 0
const messageQueue = new Map()

const sendCC = async (channel: number, number: number, value: number) => {
  if (!state.ma) return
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
        if (out && out.state === 'connected') out.send(msg)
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
const sendRaw = (msg: number[]) => {
  if (!state.ma) return
  const midiOut = state.ma.outputs.get(state.midiOutId)
  if (!midiOut) return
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
  setSpeedPreset,
  sendCC,
  sendRaw,
  getMidiOutName,
  getMidiOutId,
  getOutputs,
  getAccessError,
  init,
}
