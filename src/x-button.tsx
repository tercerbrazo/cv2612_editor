import React from 'react'
import { Icon } from './icons'

// the one × in the editor: clear, reset, dismiss or close what it sits on; `title` says which
export const XButton = ({
  title,
  onClick,
  className = '',
  large = false,
}: {
  title: string
  onClick: () => void
  className?: string
  large?: boolean // a dialog's close, drawn as an icon
}) => (
  <button
    type="button"
    className={`x-button ${className}`}
    title={title}
    aria-label={title}
    onClick={onClick}
  >
    {large ? <Icon name="close" /> : '×'}
  </button>
)
