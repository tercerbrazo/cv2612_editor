import React from 'react'
import { Icon } from './icons'
import { CELL_DRAG, TITLE } from './section-actions'

// carries a cell's sound; seen while the pointer is on the cell or the bar it is in
export const Grip = ({ sid, cid }: ChannelRef) => (
  <button
    type="button"
    className="grip"
    aria-label="drag a copy"
    draggable
    title={TITLE.dragSound}
    onMouseDown={(ev) => ev.stopPropagation()}
    onDragStart={(ev) => {
      ev.stopPropagation()
      ev.dataTransfer.setData(CELL_DRAG, JSON.stringify({ sid, cid }))
      ev.dataTransfer.effectAllowed = 'copy'
    }}
  >
    <Icon name="copyTo" />
  </button>
)

export const dragFrom = (ev: React.DragEvent): ChannelRef | null => {
  const raw = ev.dataTransfer.getData(CELL_DRAG)
  return raw ? (JSON.parse(raw) as ChannelRef) : null
}

export const carriesCell = (ev: React.DragEvent) =>
  ev.dataTransfer.types.includes(CELL_DRAG)
