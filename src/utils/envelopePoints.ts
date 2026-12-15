// The operator's envelope as the chip runs it (src/audio/ym2612.js), on the tutorial's scales:
// ENV_VIEW seconds across with the key released at gateS, dB down the side.

import { PREVIEW_NOTE } from '../audio/opn2Core.ts'
import {
  ENV_VIEW,
  envelopeCurve,
  kcodeOf,
  midiToHz,
  ymPitch,
} from '../audio/ym2612.js'

export type EnvelopeOperator = {
  ar: number
  d1: number
  sl: number
  d2: number
  rr: number
  tl: number
  rs: number
}

export const ENVELOPE_BOX = { width: 400, height: 100 }
const POINTS_PER_S = 100
const cache = new Map<string, string>()

// SVG polyline points: x = seconds, y = dB below full level
export function envelopePoints(op: EnvelopeOperator, note = PREVIEW_NOTE) {
  const key = [op.ar, op.d1, op.sl, op.d2, op.rr, op.tl, op.rs, note].join()
  let points = cache.get(key)
  if (points === undefined) {
    const { fnum, block } = ymPitch(midiToHz(note))
    const { db, perS } = envelopeCurve(op, {
      kcode: kcodeOf(fnum, block),
      perS: POINTS_PER_S,
    })
    const { width, height } = ENVELOPE_BOX
    points = Array.from(db, (v, i) => {
      const x = (i / perS / ENV_VIEW.totalS) * width
      const y = (Math.min(v, ENV_VIEW.dbRange) / ENV_VIEW.dbRange) * height
      return `${+x.toFixed(1)},${+y.toFixed(1)}`
    }).join(' ')
    cache.set(key, points)
  }
  return points
}

// where the key is released, in the same box
export const releaseX = (ENV_VIEW.gateS / ENV_VIEW.totalS) * ENVELOPE_BOX.width
