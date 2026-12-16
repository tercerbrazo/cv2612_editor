import { proxy } from 'valtio'

// the cell last clicked in the patch grid: Escape keeps it, Follow plays its scene
export const lastCell = proxy({ ref: null as ChannelRef | null })

// the scene Follow last parked the module on; null while Follow is off or can't send
export const followUi = proxy({ sounding: null as number | null })

export const lastSelected = (selection: readonly ChannelRef[]): ChannelRef => {
  const last = lastCell.ref
  return (
    selection.find((s) => last && s.sid === last.sid && s.cid === last.cid) ??
    selection[0]
  )
}
