import React from 'react'

// drawn, not typed: a glyph's look changes with each system's fonts
const Icon = ({ d }: { d: string }) => (
  <svg
    className="icon"
    viewBox="0 0 14 14"
    width="14"
    height="14"
    aria-hidden="true"
  >
    <path d={d} />
  </svg>
)

export const RevertIcon = () => (
  <Icon d="M5 2.5 2 5.5 5 8.5M2 5.5h7a3 3 0 0 1 0 6H6" />
)
// the usual download / upload pair: export lands on your disk, import comes from it
export const ExportIcon = () => <Icon d="M7 1.5V9M4 6l3 3 3-3M1.5 9v3.5h11V9" />
export const ImportIcon = () => (
  <Icon d="M7 9V1.5M4 4.5l3-3 3 3M1.5 9v3.5h11V9" />
)
