// A new deploy reloads the page, but never while the module is being flashed or MIDI Out is busy.
let holds = 0
let pendingReload: (() => void) | null = null

export function holdReload(): () => void {
  holds++
  return () => {
    holds--
    if (holds > 0 || !pendingReload) return
    const reload = pendingReload
    pendingReload = null
    reload()
  }
}

// MidiIO's: a reload mid-SYNC leaves the module half-written (and asks before leaving)
export type OutQueue = { outBusy: () => boolean; whenIdle: () => Promise<void> }

export function reloadWhenIdle(reload: () => void, out: OutQueue): void {
  const go = () => {
    if (out.outBusy()) void out.whenIdle().then(go)
    else if (holds === 0) reload()
    else pendingReload = go
  }
  go()
}
