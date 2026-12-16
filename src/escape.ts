import { useEffect, useRef } from 'react'

type Layer = { current: () => void }

// open popups, innermost last; Escape cancels the last one and no other handler sees the key
const layers: Layer[] = []
const watchers = new Set<() => void>()

window.addEventListener(
  'keydown',
  (ev) => {
    if (ev.key !== 'Escape' || ev.isComposing) return
    for (const w of watchers) w()
    const top = layers.at(-1)
    if (!top) return
    ev.preventDefault()
    ev.stopImmediatePropagation()
    top.current()
  },
  true,
)

// a parent and child opening in the same render must register parent first: effects run child-first
export function useEscape(cancel: () => void, open = true) {
  const layer = useRef(cancel)
  layer.current = cancel
  useEffect(() => {
    if (!open) return
    const l = layer
    layers.push(l)
    return () => {
      const i = layers.lastIndexOf(l)
      if (i >= 0) layers.splice(i, 1)
    }
  }, [open])
}

// sees every Escape without taking it, popup or not
export function watchEscape(fn: () => void) {
  watchers.add(fn)
  return () => {
    watchers.delete(fn)
  }
}
