import { proxy } from 'valtio'

// Web Locks: the browser frees the lock when its tab closes, crashes or reloads; no lease to time out
const LOCK = 'cv2612-editor-owner'
const RECLAIM_MS = [500, 1500]

// null until the browser answers; only the owner saves the editor's work and talks to the module
export const tabOwner = proxy<{ owns: boolean | null }>({ owns: null })
export const ownsEditor = (): boolean => tabOwner.owns === true
export const USE_THIS_TAB = 'Use this tab instead'
export const NOT_OWNER = 'the editor is open in another tab: use this tab first'

// the state the previous owner saved, loaded before this tab writes over it
let adoptSaved: () => void = () => undefined
export const onTakeOver = (adopt: () => void) => {
  adoptSaved = adopt
}

const request = (options: LockOptions, adopt: boolean, answered?: () => void) =>
  navigator.locks
    .request(LOCK, options, (lock) => {
      answered?.()
      if (!lock) {
        tabOwner.owns = false
        return
      }
      if (adopt) adoptSaved()
      tabOwner.owns = true
      return new Promise<never>(() => undefined)
    })
    .catch((e: unknown) => {
      answered?.()
      // AbortError: another tab took over
      if ((e as Error).name !== 'AbortError') console.error('tab lock:', e)
      tabOwner.owns = false
    })

// No queue: a queued tab would take over while the owner reloads. Back in a tab whose owner closed, it takes over.
const claimIfFree = () => {
  if (tabOwner.owns === false && document.visibilityState !== 'hidden')
    request({ ifAvailable: true }, true)
}

// resolves once this tab knows whether it owns the editor
export const claimEditor = (): Promise<void> =>
  new Promise((resolve) => {
    if (!navigator.locks) {
      console.warn('no Web Locks here: this tab edits without a guard')
      tabOwner.owns = true
      resolve()
      return
    }
    // a tab closed just before this one opened may still hold it for a moment
    request({ ifAvailable: true }, false, resolve).then(() => {
      if (tabOwner.owns === false)
        for (const ms of RECLAIM_MS) setTimeout(claimIfFree, ms)
    })
    window.addEventListener('focus', claimIfFree)
    document.addEventListener('visibilitychange', claimIfFree)
  })

export const takeOver = () => request({ steal: true }, true)
