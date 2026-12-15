import { ALGO_EDGES, carrierSlots, SLOT_OF_OP } from '../audio/ym2612.js'

// Carrier operators per algorithm (editor op indices): a carrier reaches the
// output, a modulator only shapes another op. Editor op ↔ chip: op0=S1, op1=S3, op2=S2, op3=S4.
export const CARRIER_OPS: Record<number, number[]> = Object.fromEntries(
  ALGO_EDGES.map((_, al) => [
    al,
    carrierSlots(al)
      .map((slot) => SLOT_OF_OP.indexOf(slot))
      .sort((a, b) => a - b),
  ]),
)

// editor op index → the chip S-digit drawn in the algorithm ASCII
// the order the editor shows operators in: S1, S2, S3, S4
export const OPERATOR_DISPLAY_ORDER = [0, 2, 1, 3] as const

export const OP_TO_DIGIT: Record<number, string> = Object.fromEntries(
  SLOT_OF_OP.map((slot, op) => [op, String(slot)]),
)
