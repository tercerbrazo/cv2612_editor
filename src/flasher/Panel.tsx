import React, { useState } from 'react'
import { HelpLink } from '../help-link'
import type { HelpTopic } from '../manual-help'
import { panelOpenKey, readItem, writeItem } from '../utils/storage'

// A System section, folded until the user opens it; the choice survives reloads, per section.
export default function Panel({
  id,
  title,
  children,
}: {
  id: HelpTopic
  title: string
  children: React.ReactNode
}) {
  const [open, setOpen] = useState(() => readItem(panelOpenKey(id)) === '1')
  return (
    <details
      className={`flasher ${id}`}
      open={open}
      onToggle={(e) => {
        const now = e.currentTarget.open
        setOpen(now)
        writeItem(panelOpenKey(id), now ? '1' : '0')
      }}
    >
      <summary>
        {title}
        <HelpLink topic={id} />
      </summary>
      {children}
    </details>
  )
}
