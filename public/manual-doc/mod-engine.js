// The X/Y/Z mix of the module (utils.h); gen_manual_data.py --check compares every input with the firmware.
const MOD = {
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
  // every trimmer read: +-6 around its centre is exactly 0, the rest re-scaled to the rails
  deadband: (att, center = 0) => {
    const hi = center + 6, lo = center - 6
    return att > hi ? Math.trunc(((att - hi) * 127) / (127 - hi)) : att < lo ? Math.trunc(((att - lo) * 128) / (128 + lo)) : 0
  },
}

export { MOD }
