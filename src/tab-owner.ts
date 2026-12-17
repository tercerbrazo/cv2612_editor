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

// true while this tab's lock callback holds the lock: a claim answered "taken" meanwhile is its own echo
let holding = false
// one ifAvailable claim in flight at a time (a second finds this tab's own lock taken); one asked
// meanwhile runs once it settles, so a lock freed in between is not missed
let claiming = false
let claimAgain = false

const request = (options: LockOptions, adopt: boolean, answered?: () => void) =>
  navigator.locks
    .request(LOCK, options, (lock) => {
      answered?.()
      if (!lock) {
        if (!holding) tabOwner.owns = false
        return
      }
      holding = true
      if (adopt) adoptSaved()
      tabOwner.owns = true
      return new Promise<never>(() => undefined)
    })
    .catch((e: unknown) => {
      answered?.()
      holding = false
      // AbortError: another tab took over
      if ((e as Error).name !== 'AbortError') console.error('tab lock:', e)
      tabOwner.owns = false
    })

const claim = (adopt: boolean, answered?: () => void): Promise<void> => {
  if (claiming) {
    claimAgain = true
    answered?.()
    return Promise.resolve()
  }
  claiming = true
  return request({ ifAvailable: true }, adopt, answered).finally(() => {
    claiming = false
    if (claimAgain) {
      claimAgain = false
      claimIfFree()
    }
  })
}

// No queue: a queued tab would take over while the owner reloads. Back in a tab whose owner closed, it takes over.
const claimIfFree = () => {
  if (tabOwner.owns === false && document.visibilityState !== 'hidden')
    void claim(true)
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
    claim(false, resolve).then(() => {
      if (tabOwner.owns === false)
        for (const ms of RECLAIM_MS) setTimeout(claimIfFree, ms)
    })
    window.addEventListener('focus', claimIfFree)
    document.addEventListener('visibilitychange', claimIfFree)
  })

export const takeOver = () => {
  if (!holding) void request({ steal: true }, true)
}
