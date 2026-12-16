import React from 'react'
import { CELL_DRAG, TITLE } from './section-actions'

// carries a cell's sound; six drawn dots, since a ⠿ glyph changes with the font
export const Grip = ({ sid, cid }: ChannelRef) => (
  <button
    type="button"
    className="grip"
    aria-label="drag this sound"
    draggable
    title={TITLE.dragSound}
    onMouseDown={(ev) => ev.stopPropagation()}
    onDragStart={(ev) => {
      ev.stopPropagation()
      ev.dataTransfer.setData(CELL_DRAG, JSON.stringify({ sid, cid }))
      ev.dataTransfer.effectAllowed = 'copy'
    }}
  >
    <svg viewBox="0 0 8 14" width="8" height="14" aria-hidden="true">
      {[1.5, 6.5].flatMap((x) =>
        [2, 7, 12].map((y) => (
          <circle key={`${x}${y}`} cx={x} cy={y} r={1.5} />
        )),
      )}
    </svg>
  </button>
)

export const dragFrom = (ev: React.DragEvent): ChannelRef | null => {
  const raw = ev.dataTransfer.getData(CELL_DRAG)
  return raw ? (JSON.parse(raw) as ChannelRef) : null
}

export const carriesCell = (ev: React.DragEvent) =>
  ev.dataTransfer.types.includes(CELL_DRAG)
