// The one clock for paced I/O to the module. Chrome runs a hidden page's timers once a second
// (developer.chrome.com/blog/timer-throttling-in-chrome-88); a dedicated worker's keep their delay.

type Cancel = () => void
type Timers = {
  after: (ms: number, fn: () => void) => Cancel
  every: (ms: number, fn: () => void) => Cancel
}

const WORKER_SOURCE = `const t = new Map()
onmessage = ({ data: [op, id, ms] }) => {
  if (op === 'clear') { clearTimeout(t.get(id)); clearInterval(t.get(id)); t.delete(id); return }
  t.set(id, op === 'every' ? setInterval(() => postMessage(id), ms) : setTimeout(() => { t.delete(id); postMessage(id) }, ms))
}`

const pageTimers: Timers = {
  after: (ms, fn) => {
    const id = setTimeout(fn, ms)
    return () => clearTimeout(id)
  },
  every: (ms, fn) => {
    const id = setInterval(fn, ms)
    return () => clearInterval(id)
  },
}

const workerTimers = (worker: Worker): Timers => {
  const due = new Map<number, { fn: () => void; once: boolean }>()
  let next = 1
  worker.onmessage = ({ data: id }: MessageEvent<number>) => {
    const t = due.get(id)
    if (!t) return
    if (t.once) due.delete(id)
    t.fn()
  }
  const start = (op: 'after' | 'every', ms: number, fn: () => void) => {
    const id = next++
    due.set(id, { fn, once: op === 'after' })
    worker.postMessage([op, id, ms])
    return () => {
      if (!due.delete(id)) return
      worker.postMessage(['clear', id])
    }
  }
  return {
    after: (ms, fn) => start('after', ms, fn),
    every: (ms, fn) => start('every', ms, fn),
  }
}

let timers: Timers | null = null
let clock: () => number = Date.now
// node tests: a virtual clock, so a fake device's windows follow the protocol, not the CPU
export function setPaceClock(t: Timers & { now: () => number }) {
  timers = t
  clock = t.now
}
export const paceNow = (): number => clock()
const get = (): Timers => {
  if (timers) return timers
  try {
    const url = URL.createObjectURL(
      new Blob([WORKER_SOURCE], { type: 'text/javascript' }),
    )
    timers = workerTimers(new Worker(url))
  } catch (e) {
    // no Worker (node tests, a locked-down page): the page's own timers, throttled when hidden
    if (typeof Worker !== 'undefined')
      console.warn('paced timers on the page:', e)
    timers = pageTimers
  }
  return timers
}

export const paceAfter = (ms: number, fn: () => void): Cancel =>
  get().after(ms, fn)
export const paceEvery = (ms: number, fn: () => void): Cancel =>
  get().every(ms, fn)
export const paceSleep = (ms: number): Promise<void> =>
  new Promise((r) => {
    paceAfter(ms, r)
  })
