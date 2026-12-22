import React from 'react'

// every action icon, drawn on one 14px grid with one stroke: a typed glyph's size and
// baseline change with each font
const PATH = {
  play: 'M4 2.5v9l7.5-4.5z',
  stop: 'M3.5 3.5h7v7h-7z',
  save: 'M2.5 2.5h7l2 2v7h-9zM4.5 2.5v3h4v-3M4.5 11.5v-3h5v3',
  revert: 'M5 2.5 2 5.5 5 8.5M2 5.5h7a3 3 0 0 1 0 6H6',
  rename: 'M9 2.5l2.5 2.5L5 11.5H2.5V9zM7.5 4l2.5 2.5',
  copy: 'M5 5h6.5v6.5H5zM9 5V2.5H2.5V9H5',
  create: 'M7 2.5v9M2.5 7h9',
  export: 'M7 2v6.5M4.5 6 7 8.5 9.5 6M2.5 9.5v2h9v-2',
  import: 'M7 8.5V2M4.5 4.5 7 2l2.5 2.5M2.5 9.5v2h9v-2',
  browse: 'M2.5 3.5h9M2.5 7h9M2.5 10.5h9',
  link: 'M6 8a2.5 2.5 0 0 0 3.5 0l2-2A2.5 2.5 0 0 0 8 2.5l-1 1M8 6a2.5 2.5 0 0 0-3.5 0l-2 2A2.5 2.5 0 0 0 6 11.5l1-1',
  hold: 'M3 9.5a4 4 0 0 1 0-5h6.5M8 2.5l1.5 2-1.5 2M11 4.5a4 4 0 0 1 0 5H4.5M6 11.5l-1.5-2 1.5-2',
  delete: 'M2.5 4h9M5.5 4V2.5h3V4M3.5 4l.5 7.5h6l.5-7.5M6 6v3.5M8 6v3.5',
  live: 'M7 2.5a4.5 4.5 0 1 1 0 9 4.5 4.5 0 1 1 0-9M7 7 4.9 4.9',
  steps: 'M2.5 2.5h2.5v2.5H2.5zM5.75 5.75h2.5v2.5h-2.5zM9 9h2.5v2.5H9z',
  help: 'M7 1.5a5.5 5.5 0 1 1 0 11 5.5 5.5 0 1 1 0-11M5.4 5.6a1.6 1.6 0 1 1 2.3 1.4c-.45.25-.7.55-.7 1.1v.3M7 10.1v.05',
} as const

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
  title,
  onClick,
  disabled = false,
  pressed,
}: {
  icon: IconName
  label?: string
  title: string
  onClick: () => void
  disabled?: boolean
  pressed?: boolean // a toggle; undefined for a one-shot action
}) => (
  <button
    type="button"
    aria-label={label}
    aria-pressed={pressed}
    title={title}
    disabled={disabled}
    onClick={onClick}
  >
    <Icon name={icon} />
  </button>
)
