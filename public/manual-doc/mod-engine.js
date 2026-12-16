// The X/Y/Z mix of the module (utils.h) on its constants (#fw-data .modfacts); gen_manual_data.py --check
// compares every input with the firmware.
function makeMod(facts) {
  for (const k of ['trim_deadband', 'trim_edge_snap', 'cv_span', 'fb_max'])
    if (facts?.[k] === undefined) throw new Error(`mod engine: #fw-data modfacts lacks ${k}: run gen_manual_data.py --inject`)
  const DB = facts.trim_deadband, SNAP = facts.trim_edge_snap, [CV_LO, CV_HI] = facts.cv_span
  const MOD = {
    facts,
    clamp8: (v) => (v > 127 ? 127 : v < -128 ? -128 : v),
    // no cable: the attenuverter is the value; cable: bipolar CV (0..255, 0 V = middle) scaled by the attenuverter
    calculateMod: (inactive, cv, trim) => (inactive ? trim : MOD.clamp8(Math.floor(((cv * 2 - 255) * trim + 128) / 256))),
    linkedT: (t, w) => MOD.clamp8(t * 2 + w),
    absoluteValue: (t, maxv) => ((t + 128) * (maxv + 1)) >> 8,
    // the LED: each axis lights one colour turned right and its complement left; scaled past 255 in total
    ledMix: (x, y, z) => {
      let r = Math.max(x, 0) + Math.max(-y, 0) + Math.max(-z, 0)
      let g = Math.max(y, 0) + Math.max(-x, 0) + Math.max(-z, 0)
      let b = Math.max(z, 0) + Math.max(-y, 0) + Math.max(-x, 0)
      const t = r + g + b
      if (t > 255) { r = Math.floor((r * 255) / t); g = Math.floor((g * 255) / t); b = Math.floor((b * 255) / t) }
      return [r, g, b]
    },
    // every trimmer read: the last counts before each end are the rail, then the dead zone around the centre
    edgeSnap: (est) => (est >= SNAP ? 127 : est <= -SNAP ? -128 : est),
    deadband: (att, center = 0) => {
      const hi = center + DB, lo = center - DB
      return att > hi ? Math.trunc(((att - hi) * 127) / (127 - hi)) : att < lo ? Math.trunc(((att - lo) * 128) / (128 + lo)) : 0
    },
    trimmer: (pos) => MOD.deadband(MOD.edgeSnap(pos)),
    // a CV read (0..1023) to the 0..255 the axes use: Arduino map(), truncating, then clamped
    cvOf: (adc) => Math.min(255, Math.max(0, Math.trunc(((adc - CV_LO) * 255) / (CV_HI - CV_LO)))),
  }
  return MOD
}

export { makeMod }
