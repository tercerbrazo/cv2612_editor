// A new deploy reloads the page, but never while the module is being flashed.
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

export function reloadWhenIdle(reload: () => void): void {
  if (holds === 0) reload()
  else pendingReload = reload
}
