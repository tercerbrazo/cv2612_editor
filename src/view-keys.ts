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
  settings = false,
): boolean {
  if (shown !== view) return false
  const region =
    target && 'closest' in target
      ? (target as Element).closest(`[${KEY_SCOPE}]`)
      : null
  const scope = region?.getAttribute(KEY_SCOPE)
  return !region || scope === view || (settings && scope === 'settings')
}

type ViewEvents = {
  keydown?: (e: KeyboardEvent) => void
  keyup?: (e: KeyboardEvent) => void
  copy?: (e: ClipboardEvent) => void
  paste?: (e: ClipboardEvent) => void
}

// listens on the document; returns the cleanup. `settings`: from the settings' controls too
export function listenForView(
  view: View,
  handlers: ViewEvents,
  settings = false,
): () => void {
  const on = (e: Event) => {
    // a key let go is heard from anywhere, so what it started always ends
    if (
      e.type !== 'keyup' &&
      !keyForView(view, viewUi.shown, e.target, settings)
    )
      return
    ;(handlers[e.type as keyof ViewEvents] as (e: Event) => void)(e)
  }
  const types = Object.keys(handlers)
  for (const t of types) document.addEventListener(t, on)
  return () => {
    for (const t of types) document.removeEventListener(t, on)
  }
}

// a field with its own text undo; a select has none, so Ctrl+Z there undoes the pick it made
export const editsText = (t: EventTarget | null) =>
  t instanceof HTMLElement &&
  (t.isContentEditable ||
    t instanceof HTMLTextAreaElement ||
    (t instanceof HTMLInputElement &&
      !['range', 'checkbox', 'radio', 'button'].includes(t.type)))
