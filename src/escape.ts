import { useEffect, useRef } from 'react'

type Layer = { current: () => void }
const ESCAPE = 'Escape'

// open popups, innermost last; Escape cancels the last one and no other handler sees the key
const layers: Layer[] = []
// notices on screen: an Escape nothing else used (no popup, no hold, one cell) dismisses the last
const notices: Layer[] = []
const watchers = new Set<() => void>()

const dismissNotice = (ev: KeyboardEvent) => {
  if (ev.key === ESCAPE && !ev.defaultPrevented) notices.at(-1)?.current()
}

window.addEventListener(
  'keydown',
  (ev) => {
    if (ev.key !== ESCAPE || ev.isComposing) return
    window.removeEventListener('keydown', dismissNotice)
    for (const w of watchers) w()
    const top = layers.at(-1)
    if (!top) {
      // the window's bubble phase runs after the page's own keydown handlers
      if (notices.length)
        window.addEventListener('keydown', dismissNotice, { once: true })
      return
    }
    ev.preventDefault()
    ev.stopImmediatePropagation()
    top.current()
  },
  true,
)

const useLayer = (stack: Layer[], cancel: () => void, open: boolean) => {
  const layer = useRef(cancel)
  layer.current = cancel
  useEffect(() => {
    if (!open) return
    const l = layer
    stack.push(l)
    return () => {
      const i = stack.lastIndexOf(l)
      if (i >= 0) stack.splice(i, 1)
    }
  }, [open, stack])
}

// a popup takes Escape before anything under it
// a parent and child opening in the same render must register parent first: effects run child-first
export const usePopupEscape = (cancel: () => void, open = true) =>
  useLayer(layers, cancel, open)

// a notice that blocks nothing gets only an Escape the page did not use
export const useNoticeEscape = (cancel: () => void, open = true) =>
  useLayer(notices, cancel, open)

// sees every Escape without taking it, popup or not
export function watchEscape(fn: () => void) {
  watchers.add(fn)
  return () => {
    watchers.delete(fn)
  }
}
