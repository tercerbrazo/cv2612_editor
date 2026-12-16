// The firmware facts gen_manual_data.py writes into #fw-data; parsed per call, so no lab shares a mutable copy.
export function fwData() {
  try {
    return JSON.parse(document.getElementById('fw-data').textContent)
  } catch {
    throw new Error('manual lab: #fw-data is missing or not valid JSON: run gen_manual_data.py --inject')
  }
}
// knob positions 0..255 where scenes A-D sound pure, from the firmware's morph_segment (#fw-data .morph.segment)
export function scenePositions(segment) {
  const at = [segment.findIndex(([s, t]) => s === 0 && t <= -127), ...[0, 1, 2].map((i) => segment.findIndex(([s, t]) => s === i && t >= 127))]
  if (at.some((p) => p < 0) || at.length !== 4) throw new Error(`manual: no pure scene in the morph segments: ${at}`)
  return at
}
// the scene a knob position is closest to (not SHIFT's pick, which goes by quarters)
export const nearestScene = (pos, at) => at.reduce((b, p, i) => (Math.abs(pos - p) < Math.abs(pos - at[b]) ? i : b), 0)
// the firmware's even_zone (utils.h): one of n equal zones of a bipolar control; the dial adds n = slots
export const evenZone = (v, n) => Math.min(n - 1, Math.max(0, ((Math.round(v) + 128) * n) >> 8))
// a knob value in the middle of zone z of n
export const zoneCentre = (z, n) => ((z + 0.5) * 256) / n - 128
