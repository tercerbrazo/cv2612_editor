// Display formatting for telemetry values.
import { state as editorState } from '../context'
import instrumentBank from '../instruments.json'

export const noteName = (n: number): string => {
  const names = [
    'C',
    'C#',
    'D',
    'D#',
    'E',
    'F',
    'F#',
    'G',
    'G#',
    'A',
    'A#',
    'B',
  ]
  return `${names[n % 12]}${Math.floor(n / 12) - 2}`
}

// config-mode dial position 1..41 → name from the editor's instrument bank
// (1-based: dial 0 is the EEPROM-restore notch, not an instrument)
export const instrumentName = (n: number): string | null =>
  n >= 1 && n <= instrumentBank.length ? instrumentBank[n - 1].name : null

// pitch ADC raw (0..1023 over a 0..10V input) → volts
export const pitchVolts = (raw: number): string =>
  ((raw * 10) / 1023).toFixed(2)

// mod CV calibrated value (0..255, bipolar ±5V, 128 = 0V) → volts, signed.
// Mirrors the firmware's MOD_ADC_TO_VOLTS ((adc-512)/1023*10) scaled to the
// 8-bit calibrated domain.
export const modVolts = (v: number): string => {
  const volts = ((v - 128) * 5) / 128
  return `${volts >= 0 ? '+' : ''}${volts.toFixed(2)}`
}

// voice frequency: 1 decimal below 1kHz, whole Hz above
export const fmtHz = (hz: number): string =>
  hz < 1000 ? `${hz.toFixed(1)} Hz` : `${Math.round(hz)} Hz`

// signed cents, "+163c" style
export const fmtCents = (c: number): string =>
  `${c >= 0 ? '+' : ''}${Math.round(c)}c`

// raw MIDI pitch bend (-8192..8191) → semitones, using the editor's
// configured bend range (pbu/pbd, semitones); falls back to the raw value
// if the range isn't known
export const bendDisplay = (bend: number): string => {
  const { pbu, pbd } = editorState.settings
  if (typeof pbu !== 'number' || typeof pbd !== 'number') return `${bend}`
  const semis = bend > 0 ? (bend * pbu) / 8191 : (bend * pbd) / 8192
  return `${semis >= 0 ? '+' : ''}${semis.toFixed(2)}st`
}
