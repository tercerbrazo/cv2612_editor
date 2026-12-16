import React from 'react'
import { useEscape } from './escape'

type CardAction = { label: string; ariaLabel?: string; onClick: () => void }

// The action row every share card ends with: its primary actions, then «Not now», one button size.
// Escape is «Not now».
export const CardActions = ({
  lead,
  actions,
  onDismiss,
}: {
  lead?: string
  actions: CardAction[]
  onDismiss: () => void
}) => {
  useEscape(onDismiss)
  return (
    <footer className="card-actions">
      {lead && <span className="card-actions-lead">{lead}</span>}
      {actions.map((a) => (
        <button
          key={a.label}
          type="button"
          className="card-action primary"
          aria-label={a.ariaLabel}
          onClick={a.onClick}
        >
          {a.label}
        </button>
      ))}
      <button type="button" className="card-action" onClick={onDismiss}>
        Not now
      </button>
    </footer>
  )
}
