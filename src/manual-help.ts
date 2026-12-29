type Topic =
  | { name: string; anchor: `#${string}` }
  // the tutorial has no part for it: says why, and no help icon is shown
  | { name: string; none: string }

// Every editor section and the tutorial part that explains it: the one table for help links.
// Anchors are ids in public/manual-doc.html, which the translated page keeps as they are.
export const MANUAL_HELP = {
  'midi-out': { name: 'MIDI Out', anchor: '#editor-midi-out' },
  'midi-in': { name: 'MIDI In', anchor: '#editor-midi-in' },
  speed: { name: 'Speed', anchor: '#editor-midi-out' },
  'module-state': { name: 'Module', anchor: '#sync-verify-y-save-state' },
  module: {
    name: 'Module',
    none: 'its Global, Modulation and Sequencer parts link their own',
  },
  global: { name: 'Global', anchor: '#editor-global' },
  modulation: { name: 'Modulation', anchor: '#mod' },
  sequencer: { name: 'Sequencer', anchor: '#seq-grid' },
  patch: { name: 'Patch', anchor: '#editor-patch' },
  instrument: { name: 'Instrument', anchor: '#editor-instrument' },
  'system-midi': { name: 'MIDI output', anchor: '#update-midi' },
  'fw-target': {
    name: 'Module firmware',
    none: 'the tutorial does not explain which firmware the editor speaks to yet',
  },
  bank: { name: 'Instrument bank', anchor: '#banco' },
  firmware: { name: 'Flash firmware', anchor: '#actualizar-el-firmware' },
  calibration: { name: 'Calibrate rests', anchor: '#calibrar-los-reposos' },
  'factory-reset': { name: 'Reset to factory', anchor: '#reset-de-fabrica' },
  'tuning-check': {
    name: 'Tuning check',
    none: 'admin-only until measured on a real module',
  },
  'editor-data': { name: 'Editor backup', anchor: '#editor-backup' },
  monitor: { name: 'Monitor', none: 'admin-only bench tool' },
} as const satisfies Record<string, Topic>

export type HelpTopic = keyof typeof MANUAL_HELP

export const helpAnchor = (topic: HelpTopic): string | null => {
  const t: Topic = MANUAL_HELP[topic]
  return 'anchor' in t ? t.anchor : null
}
