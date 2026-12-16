/*
 * MIDI Implementation Chart generator — the manual appendix, generated from
 * the same tables the editor actually uses to talk to the module
 * (paramsHelpers.ts / enums.ts), so it cannot drift from the code.
 *
 * Run with: node --experimental-transform-types scripts/gen-midi-chart.mjs [out.md]
 *           ... gen-midi-chart.mjs --json   the same tables as data (the web manual reads it)
 */
import { writeFileSync } from 'node:fs'
import { glideMs } from '../src/audio/glide.ts'
import {
  ChannelParamEnum,
  COMMANDS_CHANNEL,
  MidiCommands,
  OperatorParamEnum,
  SceneParamEnum,
  SETTINGS_CHANNEL,
  SettingParamEnum,
} from '../src/enums.ts'
import { OP_TO_DIGIT, OPERATOR_DISPLAY_ORDER } from '../src/utils/carriers.ts'
import { MOD_MODE_NAMES } from '../src/utils/modModes.ts'
import { getParamMeta, getParamMidiCc } from '../src/utils/paramsHelpers.ts'

// the data behind every table below; --json prints it instead of the markdown
const PERFORMANCE = [
  {
    msg: 'Note on/off',
    effect: 'Play (mode-dependent voice allocation), velocity honored',
    es: 'Tocan según el play mode, con velocity',
  },
  {
    msg: 'Pitch bend',
    effect: '± bend range settings, applied on the quantized note',
    es: 'Según el rango de bend de los settings, sobre la nota ya cuantizada',
  },
  {
    cc: 1,
    msg: 'CC1 (mod wheel)',
    msgEs: 'CC1 (rueda de modulación)',
    effect: 'Morph blend W (holds the knob until it moves again)',
    es: 'Mueve la perilla PATCH (la retiene hasta que la perilla se mueva)',
  },
  {
    cc: 2,
    msg: 'CC2 / CC3 / CC4',
    effect: 'Modulation X / Y / Z (holds the jack+trimmer per axis)',
    es: 'Mueven los ejes X / Y / Z (cada uno retiene su jack y trimmer)',
  },
  {
    cc: 5,
    msg: 'CC5',
    effect: 'LFO rate, live (unless the LFO is bound to a modulator)',
    es: 'Velocidad del LFO, en vivo (salvo que el LFO esté asignado a un eje)',
  },
  {
    cc: 64,
    msg: 'CC64 (sustain)',
    msgEs: 'CC64 (pedal)',
    effect: 'Pedal: releasing keeps only keys still held down',
    es: 'Pedal: al soltarlo quedan sólo las teclas todavía apretadas',
  },
  {
    cc: 120,
    msg: 'CC120 (all sound off)',
    effect: 'Panic + SEQ re-sync to the downbeat',
    es: 'Pánico: corta todo y resincroniza el SEQ',
  },
  {
    cc: 123,
    msg: 'CC123 (all notes off)',
    effect: 'Releases notes (respects the pedal)',
    es: 'Suelta las notas (respeta el pedal)',
  },
].map((r) => ({ msgEs: r.msg, ...r }))
const L = []
const p = (s = '') => L.push(s)

const secs = (ms) =>
  ms < 1000 ? `${Math.round(ms)} ms` : `${(ms / 1000).toFixed(1)} s`
const GLIDE_RANGE = `${secs(glideMs(0, 12, 1))} – ${secs(glideMs(0, 12, 127))}`
const NAMES = {
  pm: 'Play mode (0-6: MONO/DUO/TRIO/CHORD/SEQ/RAND/POLY)',
  lb: 'LED brightness',
  tr: 'Transpose (64 = center)',
  tu: 'Tuning (64 = center)',
  rc: 'MIDI receive channel (0-15 = ch 1-16, 16 = OMNI)',
  stp: 'Sequencer steps',
  portamento: `Glide (0 off; 1-127 = ${GLIDE_RANGE} per octave, constant rate)`,
  vs: 'Velocity sensitivity',
  pbu: 'Pitch bend range up (semitones)',
  pbd: 'Pitch bend range down (semitones)',
  mmx: `Modulation mode X (${MOD_MODE_NAMES.map((n, i) => `${i} ${n}`).join(' / ')})`,
  mmy: `Modulation mode Y (${MOD_MODE_NAMES.map((n, i) => `${i} ${n}`).join(' / ')})`,
  mmz: `Modulation mode Z (${MOD_MODE_NAMES.map((n, i) => `${i} ${n}`).join(' / ')})`,
  qz: 'Quantize (0 off / 1 chromatic / 2-7 scales)',
  lfo: 'LFO (scene)',
  lr: 'Stereo routing L/R (⚠ writes ALL FOUR scenes at once)',
  al: 'Algorithm',
  fb: 'Feedback',
  ams: 'Amplitude mod sensitivity',
  fms: 'Frequency mod sensitivity',
  ar: 'Attack rate',
  d1: 'Decay 1 rate',
  sl: 'Sustain level',
  d2: 'Decay 2 rate',
  rr: 'Release rate',
  tl: 'Total level (volume, inverted)',
  mul: 'Multiplier',
  det: 'Detune',
  rs: 'Rate scaling',
  am: 'Amplitude mod enable',
}
// the tutorial's Spanish, one per id above; a missing one stops the run
const NAMES_ES = {
  pm: 'Play mode (0-6: MONO, DUO, TRIO, CHORD, SEQ, RAND, POLY)',
  lb: 'Brillo del LED',
  tr: 'Transpose (64 = sin corrimiento)',
  tu: 'Afinación fina (64 = centro)',
  rc: 'Canal de recepción (0-15 = canal 1-16, 16 = OMNI)',
  stp: 'Pasos del secuenciador',
  portamento: `Glide (0 apagado; 1-127 = ${GLIDE_RANGE} por octava, velocidad constante)`,
  vs: 'Sensibilidad a la velocity',
  pbu: 'Pitch bend hacia arriba (semitonos)',
  pbd: 'Pitch bend hacia abajo (semitonos)',
  mmx: `Modo del eje X (${MOD_MODE_NAMES.map((n, i) => `${i} ${n}`).join(' · ')})`,
  mmy: `Modo del eje Y (${MOD_MODE_NAMES.map((n, i) => `${i} ${n}`).join(' · ')})`,
  mmz: `Modo del eje Z (${MOD_MODE_NAMES.map((n, i) => `${i} ${n}`).join(' · ')})`,
  qz: 'Cuantizador (0 apagado · 1 cromático · 2-7 escalas)',
  lfo: 'LFO de la escena',
  lr: 'Salidas OUT 1 / OUT 2 (escribe las cuatro escenas a la vez)',
  al: 'Algoritmo',
  fb: 'Feedback',
  ams: 'Cuánto trémolo toma del LFO',
  fms: 'Cuánto vibrato toma del LFO',
  ar: 'Ataque',
  d1: 'Primera caída',
  sl: 'Nivel de sustain',
  d2: 'Segunda caída',
  rr: 'Release',
  tl: 'Volumen (al revés: 0 es el máximo)',
  mul: 'Multiplier',
  det: 'Detune',
  rs: 'Rate scaling',
  am: 'El LFO le mueve el volumen',
}
const es = (id) => {
  if (!NAMES_ES[id])
    throw new Error(`gen-midi-chart: no Spanish name for ${id}`)
  return NAMES_ES[id]
}

p('# CV2612 — MIDI Implementation Chart')
p()
p('> Generated from the editor source (`scripts/gen-midi-chart.mjs`) — the')
p('> same tables the editor uses on the wire. Do not edit by hand.')
p()
p('## Channel map')
p()
p('| Channel | Role |')
p('|---|---|')
p('| 1-12 | Patch params: channels 1-6 = scenes A/B, 7-12 = scenes C/D |')
p(
  '| receive channel (or OMNI) | Notes, bend, performance CCs — voice allocation is per play mode |',
)
p('| 15 | Settings (CC 20-34) |')
p('| 16 | Commands (CC 101-115) |')
p('| 13-14 | Unassigned |')
p()
p('> **⚠ Channel 1 warning:** CCs 9-118 on channels 1-12 EDIT the patch in')
p('> real time (see below). A controller sending stock CCs (pan, expression,')
p("> CC74…) on those channels is sculpting your sound — that's a feature,")
p('> but point your DAW at the receive channel knowingly.')
p()
p('## Performance MIDI (any receive channel)')
p()
p('| Message | Effect |')
p('|---|---|')
for (const r of PERFORMANCE) p(`| ${r.msg} | ${r.effect} |`)
p()

p('## Settings — channel 15')
p()
p('| CC | Setting | Range |')
p('|---|---|---|')
// effective ranges the firmware clamps to (values above are ignored/clamped)
const SETTING_RANGE = {
  pm: '0-6',
  rc: '0-16',
  stp: '0-15 (steps played = value+1)',
  tr: '16-112 (clamped)',
  tu: '32-96 (clamped)',
  mmx: '0-2 (unvalidated)',
  mmy: '0-2 (unvalidated)',
  mmz: '0-2 (unvalidated)',
  qz: '0-7 (clamped)',
}
const RANGE_ES = [
  ['steps played = value+1', 'pasos = valor + 1'],
  ['clamped', 'se recorta'],
  ['unvalidated', 'sin validar'],
]
const rangeEs = (r) => RANGE_ES.reduce((s, [en, es]) => s.replace(en, es), r)
const settings = Object.values(SettingParamEnum).map((id) => ({
  id,
  cc: getParamMidiCc(id, 0, 0, 0).cc,
  range: SETTING_RANGE[id] ?? '0-127',
  rangeEs: rangeEs(SETTING_RANGE[id] ?? '0-127'),
  es: es(id),
}))
for (const s of settings) p(`| ${s.cc} | ${NAMES[s.id] ?? s.id} | ${s.range} |`)
p()

p('## Patch parameters — channels 1-12')
p()
p('Value scaling: each parameter uses its native bit depth, left-aligned in')
p('the 7-bit CC value (`value = param << (7 - bits)`).')
p()
p('| CC (scene A/C) | CC (scene B/D) | Parameter | Bits | Range |')
p('|---|---|---|---|---|')
const sceneParams = Object.values(SceneParamEnum)
const chParams = ['lr', ...Object.values(ChannelParamEnum)]
const opParams = Object.values(OperatorParamEnum)
const patch = [
  ...[...sceneParams, ...chParams].map((id) => ({ id, op: null })),
  ...OPERATOR_DISPLAY_ORDER.flatMap((op) => opParams.map((id) => ({ id, op }))),
].map(({ id, op }) => ({
  id,
  // the number the editor and the algorithm drawings show, not the register-order index
  opDigit: op === null ? null : OP_TO_DIGIT[op],
  ccA: getParamMidiCc(id, 0, 0, op ?? 0).cc,
  ccB: getParamMidiCc(id, 1, 0, op ?? 0).cc,
  es: es(id),
  ...getParamMeta(id),
}))
for (const r of patch)
  p(
    `| ${r.ccA} | ${r.ccB} | ${r.opDigit === null ? '' : `Op${r.opDigit} `}${NAMES[r.id] ?? r.id} | ${r.bits} | 0-${r.max} |`,
  )
p()

p('## Commands — channel 16')
p()
p('| CC | Command | Value |')
p('|---|---|---|')
const CMD_DESC = {
  BIND_X: [
    'Bind/unbind parameter to X',
    '64+index binds, index unbinds',
    'Asignar o desasignar un parámetro a X',
    '64+índice asigna, índice desasigna',
  ],
  BIND_Y: ['Bind/unbind parameter to Y', 'idem', 'Ídem, a Y', 'ídem'],
  BIND_Z: ['Bind/unbind parameter to Z', 'idem', 'Ídem, a Z', 'ídem'],
  SET_SEQ_STEP_ON: [
    'Sequencer step on',
    'voice*16 + step',
    'Prender un paso del secuenciador',
    'voz*16 + paso',
  ],
  SET_SEQ_STEP_OFF: [
    'Sequencer step off',
    'voice*16 + step',
    'Apagar un paso del secuenciador',
    'voz*16 + paso',
  ],
  SAVE_STATE: [
    'Save everything to EEPROM',
    'any',
    'Guardar todo en la memoria',
    'cualquiera',
  ],
  CLEAR_SEQ: ['Clear the sequence', 'any', 'Borrar la secuencia', 'cualquiera'],
  CLEAR_BINDINGS: [
    'Clear all bindings',
    'any',
    'Borrar todas las asignaciones',
    'cualquiera',
  ],
  SET_CALIBRATION_STEP: [
    'Calibration step',
    '1-8 span capture, 9 rest capture, 0 exit',
    'Paso de calibración',
    '1-8 captura de rango, 9 reposos, 0 sale',
  ],
  TOGGLE_DEBUG: [
    'Telemetry stream toggle',
    '0 = off, else on',
    'Telemetría prendida / apagada',
    '0 = apagada, otro = prendida',
  ],
  SEND_CRC32_CHUNK: [
    'Sync check, 8 nibbles',
    '(index<<4) | nibble, low first',
    'Chequeo de sincronía con el editor',
    '(índice<<4) | nibble, el bajo primero',
  ],
  RELEASE_W: [
    'Hand W back to the knob (gliding)',
    'any',
    'Devolverle W a la perilla (sin salto)',
    'cualquiera',
  ],
}
const commands = Object.entries(MidiCommands)
  .filter(([, v]) => typeof v === 'number')
  .map(([name, cc]) => {
    if (!CMD_DESC[name]?.[3])
      throw new Error(`gen-midi-chart: no Spanish for command ${name}`)
    return {
      name,
      cc,
      value: CMD_DESC[name][1],
      es: CMD_DESC[name][2],
      valueEs: CMD_DESC[name][3],
    }
  })
for (const c of commands)
  p(`| ${c.cc} | ${CMD_DESC[c.name]?.[0] ?? c.name} | ${c.value} |`)
p()
p('MIDI channels above are 1-based (wire channel 0 = "channel 1").')

if (process.argv[2] === '--json') {
  process.stdout.write(
    `${JSON.stringify({
      settingsChannel: SETTINGS_CHANNEL + 1,
      commandsChannel: COMMANDS_CHANNEL + 1,
      performance: PERFORMANCE,
      settings,
      patch,
      commands,
    })}\n`,
  )
  process.exit(0)
}
const out = `${L.join('\n')}\n`
const dest = process.argv[2]
if (dest) writeFileSync(dest, out)
else process.stdout.write(out)
console.error(`chart: ${L.length} lines${dest ? ` → ${dest}` : ''}`)
