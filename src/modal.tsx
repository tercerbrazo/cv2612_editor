// The only dialog primitive: aria-modal, Tab kept inside, the page behind inert, focus back on close.
import React, { useLayoutEffect, useRef } from 'react'
import { nextStop } from './utils/focusStops'

const TABBABLE =
  'a[href], button, input, select, textarea, summary, [tabindex]:not([tabindex="-1"])'
// stay operable over a dialog: notices (Use this tab, Undo) and tooltips
const STAYS_LIVE = '[role=alert], [role=status], [role=tooltip]'
const INERT = 'inert'

const stopsIn = (box: HTMLElement) =>
  [...box.querySelectorAll<HTMLElement>(TABBABLE)].filter(
    (el) =>
      !(el as HTMLButtonElement).disabled &&
      el.tabIndex >= 0 &&
      el.getClientRects().length > 0 &&
      !el.closest(`[${INERT}]`),
  )

// open dialogs, innermost last: only the last one is operable
const open: { root: HTMLElement; box: HTMLElement }[] = []
const madeInert = new Set<Element>()

function inertAround(root: HTMLElement | undefined) {
  for (const el of madeInert) el.removeAttribute(INERT)
  madeInert.clear()
  for (let at = root; at?.parentElement; at = at.parentElement) {
    if (at === document.body) break
    for (const sib of at.parentElement.children)
      if (sib !== at && !sib.hasAttribute(INERT) && !sib.matches(STAYS_LIVE)) {
        sib.setAttribute(INERT, '')
        madeInert.add(sib)
      }
  }
}

// a popover's box sits at the end of <body>: focusing it must not scroll the page there
const enter = (box: HTMLElement) =>
  (stopsIn(box)[0] ?? box).focus({ preventScroll: true })

if (typeof document !== 'undefined')
  document.addEventListener('focusin', (e) => {
    const top = open.at(-1)
    const t = e.target as Element
    if (top && !top.box.contains(t) && !t.closest?.(STAYS_LIVE)) enter(top.box)
  })

export const Dialog = ({
  label,
  className,
  backdrop = 'modal',
  boxRef,
  modal = true,
  children,
}: {
  label: string
  className?: string
  // the full-screen layer's class; null for a popover with no backdrop
  backdrop?: string | null
  boxRef?: React.MutableRefObject<HTMLDivElement | null>
  // false: the page stays live (a popover), and focus goes back only if it is still inside
  modal?: boolean
  children: React.ReactNode
}) => {
  const rootRef = useRef<HTMLDivElement>(null)
  const ref = useRef<HTMLDivElement | null>(null)
  // read in render: a field's autoFocus moves focus before any effect runs
  const opener = useRef<Element | null | undefined>(undefined)
  if (opener.current === undefined) opener.current = document.activeElement
  useLayoutEffect(() => {
    const box = ref.current
    if (!box) return
    if (!modal) {
      enter(box)
      return () => {
        const back = opener.current
        const at = document.activeElement
        const stayed =
          !at || at === document.body || box.contains(at) || !at.isConnected
        if (stayed && back instanceof HTMLElement && back.isConnected)
          back.focus()
      }
    }
    const entry = { root: rootRef.current ?? box, box }
    open.push(entry)
    inertAround(entry.root)
    if (!box.contains(document.activeElement)) enter(box)
    return () => {
      open.splice(open.indexOf(entry), 1)
      inertAround(open.at(-1)?.root)
      const back = opener.current
      if (
        back instanceof HTMLElement &&
        back.isConnected &&
        !back.closest(`[${INERT}]`)
      )
        back.focus()
    }
  }, [modal])
  const onKeyDown = (e: React.KeyboardEvent<HTMLDivElement>) => {
    if (!modal || e.key !== 'Tab' || e.altKey || e.ctrlKey || e.metaKey) return
    const stops = stopsIn(e.currentTarget)
    const at = stops.indexOf(document.activeElement as HTMLElement)
    const next = nextStop(stops.length, at, e.shiftKey)
    e.preventDefault()
    if (next >= 0) stops[next].focus()
  }
  const box = (
    <div
      ref={(el) => {
        ref.current = el
        if (boxRef) boxRef.current = el
      }}
      className={className}
      role="dialog"
      aria-modal="true"
      {...(!modal && { 'aria-modal': undefined })}
      aria-label={label}
      tabIndex={-1}
      onKeyDown={onKeyDown}
    >
      {children}
    </div>
  )
  return backdrop === null ? (
    box
  ) : (
    <div ref={rootRef} className={backdrop}>
      {box}
    </div>
  )
}
