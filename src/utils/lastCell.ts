import { proxy } from 'valtio'

// the cell last clicked in the patch grid: Escape keeps it, Live plays its scene
// shift+click spans from it, as in a spreadsheet
export const lastCell = proxy({ ref: null as ChannelRef | null })

// live: the Live toggle; sounding: the scene last sent to the module, null with Live off or no MIDI Out
export const followUi = proxy({ live: false, sounding: null as number | null })

// a saved cell counts only if it is one of the selected cells; anything else is ignored
export const restoreLastCell = (
  raw: string | null,
  selection: CellSelection,
): ChannelRef | null => {
  let v: unknown
  try {
    v = JSON.parse(raw ?? 'null')
  } catch {
    return null
  }
  if (typeof v !== 'object' || v === null) return null
  const { sid, cid } = v as Record<string, unknown>
  const kept = selection.find((s) => s.sid === sid && s.cid === cid)
  return kept ? { sid: kept.sid, cid: kept.cid } : null
}

// the cell edits show and preview: the last clicked one, else the first selected
export const lastSelected = (selection: CellSelection): ChannelRef => {
  const last = lastCell.ref
  return (
    selection.find((s) => last && s.sid === last.sid && s.cid === last.cid) ??
    (selection as unknown as readonly ChannelRef[])[0]
  )
}
