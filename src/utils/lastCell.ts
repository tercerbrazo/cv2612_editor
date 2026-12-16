import { proxy } from 'valtio'

// the cell last clicked in the patch grid: Escape keeps it, the Instrument bar's 🔗 links it
// shift+click spans from it, as in a spreadsheet
export const lastCell = proxy({ ref: null as ChannelRef | null })

export const lastSelected = (selection: readonly ChannelRef[]): ChannelRef => {
  const last = lastCell.ref
  return (
    selection.find((s) => last && s.sid === last.sid && s.cid === last.cid) ??
    selection[0]
  )
}
