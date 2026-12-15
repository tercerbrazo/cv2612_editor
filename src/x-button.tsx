import React from 'react'

// the one × in the editor: clear, reset, dismiss or close what it sits on; `title` says which
export const XButton = ({
  title,
  onClick,
  className = '',
}: {
  title: string
  onClick: () => void
  className?: string
}) => (
  <button
    type="button"
    className={`x-button ${className}`}
    title={title}
    aria-label={title}
    onClick={onClick}
  >
    ×
  </button>
)
