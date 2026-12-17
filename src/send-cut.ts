// the words of the take-over notices (send-cut-notice.tsx), shared with the browser test
import type { SendCut } from './midi-io.ts'

export const SEND_SYNC = 'Send SYNC'

const what = ({ messages, sync }: SendCut) =>
  sync ? 'A SYNC' : `${messages} MIDI message${messages === 1 ? '' : 's'}`

export const cutHereText = (c: SendCut) =>
  `${what(c)} from this tab did not reach the module: the editor is open in another tab${c.sync ? ', which offers to send it again' : ''}.`

export const cutThereText = (c: SendCut) =>
  `${what(c)} from the other tab was cut short when this tab took over: the module may not hold what the editor shows.`
