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
