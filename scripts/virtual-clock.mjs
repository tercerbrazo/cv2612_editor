// A clock for src/utils/pace.ts that moves only when everything runnable has run: a fake device's
// windows then open and close with the protocol, not with how busy the machine is.
import { setPaceClock } from '../src/utils/pace.ts'

export function virtualClock() {
  let now = 0
  let seq = 0
  let stepping = false
  const due = []
  const step = () => {
    stepping = false
    if (!due.length) return
    due.sort((a, b) => a.at - b.at || a.seq - b.seq)
    const t = due.shift()
    now = t.at
    if (t.every) {
      t.at = now + t.every
      t.seq = seq++
      due.push(t)
    }
    t.fn()
    kick()
  }
  const kick = () => {
    if (stepping || !due.length) return
    stepping = true
    setImmediate(step)
  }
  const start = (ms, fn, every) => {
    const t = { at: now + Math.max(0, ms), seq: seq++, fn, every }
    due.push(t)
    kick()
    return () => {
      const i = due.indexOf(t)
      if (i >= 0) due.splice(i, 1)
    }
  }
  return {
    now: () => now,
    after: (ms, fn) => start(ms, fn, 0),
    every: (ms, fn) => start(ms, fn, Math.max(1, ms)),
  }
}

// one per process: a second clock would strand the fakes reading the first
let installed = null
export const installVirtualClock = () => {
  if (!installed) {
    installed = virtualClock()
    setPaceClock(installed)
  }
  return installed
}
