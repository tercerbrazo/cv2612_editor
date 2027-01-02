// The only way to listen for page-wide shortcuts (keys, copy, paste): they act for one view.
export type View = 'editor' | 'system' | 'manual' | 'monitor'

// the view on screen; App keeps it current
export const viewUi: { shown: View } = { shown: 'editor' }

// marks a region and its controls; keys there belong to that view, or to none ("settings")
export const KEY_SCOPE = 'data-key-scope'
export type KeyScope = View | 'settings'
export const keyScope = (scope: KeyScope) => ({ [KEY_SCOPE]: scope })

// hidden views keep their listeners mounted: their shortcuts must not edit what nobody sees
export function keyForView(
  view: View,
  shown: View,
  target: EventTarget | null,
): boolean {
  if (shown !== view) return false
  const region =
    target && 'closest' in target
      ? (target as Element).closest(`[${KEY_SCOPE}]`)
      : null
  return !region || region.getAttribute(KEY_SCOPE) === view
}

type ViewEvents = {
  keydown?: (e: KeyboardEvent) => void
  keyup?: (e: KeyboardEvent) => void
  copy?: (e: ClipboardEvent) => void
  paste?: (e: ClipboardEvent) => void
}

// listens on the document; returns the cleanup
export function listenForView(view: View, handlers: ViewEvents): () => void {
  const on = (e: Event) => {
    if (!keyForView(view, viewUi.shown, e.target)) return
    ;(handlers[e.type as keyof ViewEvents] as (e: Event) => void)(e)
  }
  const types = Object.keys(handlers)
  for (const t of types) document.addEventListener(t, on)
  return () => {
    for (const t of types) document.removeEventListener(t, on)
  }
}
