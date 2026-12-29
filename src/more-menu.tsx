import React, {
  type ReactNode,
  useEffect,
  useId,
  useRef,
  useState,
} from 'react'

// APG menu button: Enter/Space/↓ open on the first item, ↑ on the last; Escape and Tab close
export const MoreMenu = ({
  label,
  active,
  children,
}: {
  label: string
  active: boolean
  children: ReactNode
}) => {
  const [open, setOpen] = useState(false)
  const button = useRef<HTMLButtonElement>(null)
  const menu = useRef<HTMLDivElement>(null)
  const id = useId()
  // the menu stays mounted (hidden when shut), so its ref is always set here
  const items = () => [
    ...(menu.current as HTMLDivElement).querySelectorAll<HTMLElement>(
      '[role="menuitem"]',
    ),
  ]
  const focusItem = (i: number) => {
    const all = items()
    all[(i + all.length) % all.length]?.focus()
  }
  const show = (first: 'first' | 'last') => {
    setOpen(true)
    requestAnimationFrame(() => focusItem(first === 'first' ? 0 : -1))
  }
  const close = (refocus: boolean) => {
    setOpen(false)
    if (refocus) button.current?.focus()
  }
  useEffect(() => {
    if (!open) return
    const onDown = (e: PointerEvent) => {
      const t = e.target as Node
      if (!menu.current?.contains(t) && !button.current?.contains(t))
        setOpen(false)
    }
    document.addEventListener('pointerdown', onDown)
    return () => document.removeEventListener('pointerdown', onDown)
  }, [open])

  return (
    <div className="more-menu">
      <button
        ref={button}
        type="button"
        className={active ? 'active' : undefined}
        aria-label={label}
        aria-haspopup="menu"
        aria-expanded={open}
        aria-controls={id}
        onClick={() => (open ? close(false) : show('first'))}
        onKeyDown={(e) => {
          if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
            e.preventDefault()
            show(e.key === 'ArrowDown' ? 'first' : 'last')
          }
        }}
      >
        <svg viewBox="0 0 20 20" aria-hidden="true">
          <path d="M3 5h14M3 10h14M3 15h14" />
        </svg>
      </button>
      <div
        ref={menu}
        id={id}
        role="menu"
        aria-label={label}
        hidden={!open}
        onClick={() => close(false)}
        onKeyDown={(e) => {
          const i = items().indexOf(document.activeElement as HTMLElement)
          const move: Record<string, () => void> = {
            ArrowDown: () => focusItem(i + 1),
            ArrowUp: () => focusItem(i - 1),
            Home: () => focusItem(0),
            End: () => focusItem(-1),
            Escape: () => close(true),
          }
          if (e.key === 'Tab') return setOpen(false)
          if (!move[e.key]) return
          e.preventDefault()
          e.stopPropagation()
          move[e.key]()
        }}
      >
        {children}
      </div>
    </div>
  )
}
