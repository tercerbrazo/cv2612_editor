import React, { useState } from 'react'

const storageKey = (id: string) => `panel.${id}.open`

// A System section the user folds; the choice survives reloads, per section.
export default function Panel({
  id,
  title,
  children,
}: {
  id: string
  title: string
  children: React.ReactNode
}) {
  const [open, setOpen] = useState(
    () => localStorage.getItem(storageKey(id)) !== '0',
  )
  return (
    <details
      className={`flasher ${id}`}
      open={open}
      onToggle={(e) => {
        const now = e.currentTarget.open
        setOpen(now)
        localStorage.setItem(storageKey(id), now ? '1' : '0')
      }}
    >
      <summary>{title}</summary>
      {children}
    </details>
  )
}
