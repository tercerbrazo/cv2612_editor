import React from 'react'
import { ICON_PATH as PATH } from './icon-paths.js'

export type IconName = keyof typeof PATH

export const Icon = ({ name }: { name: IconName }) => (
  <svg
    className="icon"
    viewBox="0 0 14 14"
    width="14"
    height="14"
    aria-hidden="true"
  >
    <path d={PATH[name]} />
  </svg>
)

// one toolbar button: same box, same icon grid; it disables instead of disappearing,
// so each action keeps its column in every bar
export const Action = ({
  icon,
  label = icon,
  text,
  title,
  onClick,
  disabled = false,
  pressed,
}: {
  icon: IconName
  label?: string
  text?: string // shown beside the icon
  title: string
  onClick: () => void
  disabled?: boolean
  pressed?: boolean // a toggle; undefined for a one-shot action
}) => (
  <button
    type="button"
    className={text && 'text'}
    aria-label={label}
    aria-pressed={pressed}
    title={title}
    disabled={disabled}
    onClick={onClick}
  >
    <Icon name={icon} />
    {text}
  </button>
)
