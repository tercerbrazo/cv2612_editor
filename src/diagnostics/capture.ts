// Audio input for the diagnostics: raw samples (no browser processing) and a count of the
// frames delivered against the computer's clock, so a lying sample rate shows.
import { rmsOf } from './pitch'

// Chrome's voice processing changes level and pitch-tracking noise: all three off
export const RAW_AUDIO: MediaTrackConstraints = {
  echoCancellation: false,
  noiseSuppression: false,
  autoGainControl: false,
  channelCount: { ideal: 2 },
}

const TAP = `class Tap extends AudioWorkletProcessor {
  process(inputs) {
    const i = inputs[0] || []
    this.port.postMessage({ n: 128, ch: i.map((c) => c.slice()) })
    return true
  }
}
registerProcessor('diagnostics-tap', Tap)`

export const listInputs = async (): Promise<MediaDeviceInfo[]> =>
  (await navigator.mediaDevices.enumerateDevices()).filter(
    (d) => d.kind === 'audioinput',
  )

export type Input = {
  sampleRate: number
  deviceRate: number | null
  channels: () => number
  record: (ms: number, signal?: AbortSignal) => Promise<Float32Array[]>
  clockPoints: () => [number, number][]
  close: () => void
}

export async function openInput(deviceId: string): Promise<Input> {
  const stream = await navigator.mediaDevices.getUserMedia({
    audio: {
      ...RAW_AUDIO,
      ...(deviceId ? { deviceId: { exact: deviceId } } : {}),
    },
  })
  const track = stream.getAudioTracks()[0]
  const deviceRate = track?.getSettings().sampleRate ?? null
  const ctx = new AudioContext()
  const url = URL.createObjectURL(
    new Blob([TAP], { type: 'application/javascript' }),
  )
  try {
    await ctx.audioWorklet.addModule(url)
  } finally {
    URL.revokeObjectURL(url)
  }
  await ctx.resume()
  const src = ctx.createMediaStreamSource(stream)
  const tap = new AudioWorkletNode(ctx, 'diagnostics-tap')
  const mute = ctx.createGain()
  mute.gain.value = 0
  src.connect(tap).connect(mute).connect(ctx.destination)

  let frames = 0
  let chans = 0
  const points: [number, number][] = []
  let sink: {
    bufs: Float32Array[][]
    need: number
    got: number
    done: () => void
  } | null = null
  tap.port.onmessage = (
    ev: MessageEvent<{ n: number; ch: Float32Array[] }>,
  ) => {
    frames += ev.data.n
    points.push([performance.now(), frames])
    if (ev.data.ch.length) chans = ev.data.ch.length
    const s = sink
    if (!s) return
    s.bufs.push(ev.data.ch.length ? ev.data.ch : [new Float32Array(ev.data.n)])
    s.got += ev.data.n
    if (s.got >= s.need) s.done()
  }

  const record = (ms: number, signal?: AbortSignal) =>
    new Promise<Float32Array[]>((resolve, reject) => {
      const need = Math.round((ms / 1000) * ctx.sampleRate)
      const bufs: Float32Array[][] = []
      const finish = () => {
        sink = null
        signal?.removeEventListener('abort', abort)
        const n = Math.max(...bufs.map((b) => b.length))
        resolve(
          Array.from({ length: n }, (_, c) => {
            const out = new Float32Array(need)
            let at = 0
            for (const b of bufs) {
              const part = (b[c] ?? b[0]).subarray(0, need - at)
              out.set(part, at)
              at += part.length
              if (at >= need) break
            }
            return out
          }),
        )
      }
      const abort = () => {
        sink = null
        reject(new DOMException('cancelled', 'AbortError'))
      }
      signal?.addEventListener('abort', abort)
      sink = { bufs, need, got: 0, done: finish }
    })

  return {
    sampleRate: ctx.sampleRate,
    deviceRate,
    channels: () => chans,
    record,
    clockPoints: () => points,
    close: () => {
      for (const t of stream.getTracks()) t.stop()
      void ctx.close()
    },
  }
}

export const levelDb = (x: Float32Array) => 20 * Math.log10(rmsOf(x) || 1e-9)
