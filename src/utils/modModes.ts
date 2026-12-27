// index = the MIDI value of mmx/mmy/mmz = firmware modulation_mode_t
export const MOD_MODE_NAMES = ['OVERRIDE', 'MORPH', 'PATCH+CV'] as const
// menus list the factory mode first and the advanced one last, as the tutorial does
export const MOD_MODE_MENU = [2, 1, 0] as const
export const MOD_MODE_HINT = [
  'PATCH+CV (factory): the CV nudges the PATCH knob around where you left it; the trimmer sets how far. With no cable the trimmer alone shifts it, so centre it to keep the A-D marks.',
  'MORPH: the CV sweeps the knob from scene A to D; where you left it does not matter.',
  'OVERRIDE (advanced): knob and scenes are ignored; the CV sets the bound values directly.',
  'Only the parameters bound to the axis follow it.',
].join('\n')
// index = the MIDI value of mo = firmware morph_mode_t
export const MORPH_MODE_NAMES = [
  'Continuous',
  'At strike',
  'At strike + velocity',
] as const
export const MORPH_MODE_HINT = [
  'Continuous (factory): every sounding voice follows the knob and X/Y/Z.',
  'At strike: each voice keeps the W/X/Y/Z it had when it was struck; moving the knob shapes the next note.',
  'At strike + velocity: the same, and a softer note starts lower, toward scene A (2 steps of W per velocity step under 127).',
  'The LFO and the DUO/TRIO/CHORD intervals stay live.',
].join('\n')
