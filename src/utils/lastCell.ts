import { proxy } from 'valtio'

// the cell last clicked in the patch grid: Escape keeps it, Follow plays its scene
// shift+click spans from it, as in a spreadsheet
export const lastCell = proxy({ ref: null as ChannelRef | null })

// the scene last sent to the module (▶ or Follow); null until one is sent or with no MIDI Out
export const followUi = proxy({ sounding: null as number | null })

export const lastSelected = (selection: readonly ChannelRef[]): ChannelRef => {
  const last = lastCell.ref
  return (
    selection.find((s) => last && s.sid === last.sid && s.cid === last.cid) ??
    selection[0]
  )
}
