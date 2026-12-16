import React from 'react'
import { CELL_DRAG, GLYPH, TITLE } from './section-actions'

// ⠿ carries a cell's sound; drawn by CSS from data-glyph so the cell's text stays its name
export const Grip = ({ sid, cid }: ChannelRef) => (
  <button
    type="button"
    className="grip"
    aria-label="drag this sound"
    data-glyph={GLYPH.grip}
    draggable
    title={TITLE.dragSound}
    onMouseDown={(ev) => ev.stopPropagation()}
    onDragStart={(ev) => {
      ev.stopPropagation()
      ev.dataTransfer.setData(CELL_DRAG, JSON.stringify({ sid, cid }))
      ev.dataTransfer.effectAllowed = 'copy'
    }}
  />
)

export const dragFrom = (ev: React.DragEvent): ChannelRef | null => {
  const raw = ev.dataTransfer.getData(CELL_DRAG)
  return raw ? (JSON.parse(raw) as ChannelRef) : null
}

export const carriesCell = (ev: React.DragEvent) =>
  ev.dataTransfer.types.includes(CELL_DRAG)
