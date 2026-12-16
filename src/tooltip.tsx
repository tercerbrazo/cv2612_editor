import React, { useEffect, useRef, useState } from 'react'
import { watchEscape } from './escape'

// The one tooltip: shows `data-title` and `title` of whatever is hovered or focused, from a
// layer outside it, so no ancestor's filter, opacity or overflow can dim, tint or clip it.
const SOURCE = '[data-title], [title], [data-tip-title]'
const GAP = 6

type Tip = { text: string; x: number; y: number; below: boolean }

function tooltipText(el: Element): string {
  const own = el.getAttribute('title') ?? el.getAttribute('data-tip-title')
  return [el.getAttribute('data-title'), own].filter(Boolean).join('\n')
}

export const TooltipLayer = () => {
  const [tip, setTip] = useState<Tip | null>(null)
  const box = useRef<HTMLDivElement>(null)
  const anchor = useRef<Element | null>(null)

  useEffect(() => {
    // the native tooltip would show the same title a second time
    const muteNative = (el: Element) => {
      const t = el.getAttribute('title')
      if (t === null) return
      el.setAttribute('data-tip-title', t)
      el.removeAttribute('title')
    }
    const restoreNative = (el: Element | null) => {
      const t = el?.getAttribute('data-tip-title')
      if (!el || t == null) return
      el.setAttribute('title', t)
      el.removeAttribute('data-tip-title')
    }
    const hide = () => {
      restoreNative(anchor.current)
      anchor.current = null
      setTip(null)
    }
    const show = (ev: Event) => {
      // focus left behind by a click is not a request for help; keyboard focus is
      if (
        ev.type === 'focusin' &&
        !(ev.target as Element).matches?.(':focus-visible')
      )
        return
      const el = (ev.target as Element | null)?.closest?.(SOURCE) ?? null
      if (el === anchor.current && el?.isConnected) return
      hide()
      if (!el) return
      const text = tooltipText(el)
      if (!text) return
      muteNative(el)
      anchor.current = el
      const r = el.getBoundingClientRect()
      const below = r.top < 48
      setTip({
        text,
        x: r.left + r.width / 2,
        y: below ? r.bottom : r.top,
        below,
      })
    }
    // the hovered element can unmount under the pointer (a closing modal); its tooltip goes with it
    const gone = new MutationObserver(() => {
      if (anchor.current && !anchor.current.isConnected) hide()
    })
    gone.observe(document.body, { childList: true, subtree: true })
    document.addEventListener('pointerover', show)
    document.addEventListener('focusin', show)
    document.addEventListener('pointerdown', hide)
    document.addEventListener('scroll', hide, true)
    window.addEventListener('blur', hide)
    const unwatch = watchEscape(hide)
    return () => {
      unwatch()
      document.removeEventListener('pointerover', show)
      document.removeEventListener('focusin', show)
      document.removeEventListener('pointerdown', hide)
      document.removeEventListener('scroll', hide, true)
      window.removeEventListener('blur', hide)
      gone.disconnect()
      hide()
    }
  }, [])

  // keep the bubble inside the viewport once its width is known
  useEffect(() => {
    const el = box.current
    if (!el || !tip) return
    const w = el.offsetWidth
    const left = Math.max(
      GAP,
      Math.min(window.innerWidth - w - GAP, tip.x - w / 2),
    )
    el.style.left = `${left}px`
    el.style.top = tip.below
      ? `${tip.y + GAP}px`
      : `${tip.y - el.offsetHeight - GAP}px`
    el.style.visibility = 'visible'
  }, [tip])

  if (!tip) return null
  return (
    <div
      ref={box}
      className="tooltip-layer"
      role="tooltip"
      style={{ visibility: 'hidden' }}
    >
      {tip.text}
    </div>
  )
}
