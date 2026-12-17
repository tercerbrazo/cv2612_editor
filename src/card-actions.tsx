import React from 'react'
import { useSnapshot } from 'valtio'
import { usePopupEscape } from './escape'
import { UseThisTab } from './tab-notice'
import { tabOwner } from './tab-owner'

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
  usePopupEscape(onDismiss)
  const readOnly = useSnapshot(tabOwner).owns === false
  return (
    <footer className="card-actions">
      {readOnly ? (
        // the card's actions change the editor: a read-only tab takes it over first
        <UseThisTab className="card-action primary" />
      ) : (
        <>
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
        </>
      )}
      <button type="button" className="card-action" onClick={onDismiss}>
        Not now
      </button>
    </footer>
  )
}
