/*
 * MIDI Implementation Chart generator — the manual appendix, generated from
 * the same tables the editor actually uses to talk to the module
 * (paramsHelpers.ts / enums.ts), so it cannot drift from the code.
 *
 * Run with: node --experimental-transform-types scripts/gen-midi-chart.mjs [out.md]
 *           ... gen-midi-chart.mjs --json   the same tables as data (the web manual reads it)
 */
import { writeFileSync } from 'node:fs'
import {
  ChannelParamEnum,
  COMMANDS_CHANNEL,
  MidiCommands,
  OperatorParamEnum,
  PlayModeEnum,
  SceneParamEnum,
  SETTINGS_CHANNEL,
  SettingParamEnum,
} from '../src/enums.ts'
import { OP_TO_DIGIT, OPERATOR_DISPLAY_ORDER } from '../src/utils/carriers.ts'
import {
  ALL_NOTES_OFF_CC,
  ALL_SOUND_OFF_CC,
  CAL_STEP_CAPTURE_RESTS,
  CHANNELS_COUNT,
  CRC32_CHUNK_BITS,
  CRC32_CHUNKS,
  GLOBAL_LFO_CC,
  MOD_X_CC,
  MOD_Y_CC,
  MOD_Z_CC,
  PARAM_INDEX_HI,
  SEQ_STEP_SLOTS,
} from '../src/utils/fwProtocol.gen.ts'
import { MOD_MODE_NAMES } from '../src/utils/modModes.ts'
import { MORPH_OPTS_VALID } from '../src/utils/morphOptions.gen.ts'
import { MOD_W_CC } from '../src/utils/morphScenes.gen.ts'
import {
  ENUM_SETTINGS,
  getParamMeta,
  getParamMidiCc,
} from '../src/utils/paramsHelpers.ts'
import { PEDAL_CC, PEDAL_DOWN_MIN } from '../src/utils/playModes.gen.ts'
import { SETTING_PARAM_MIDI_CC } from '../src/utils/settingsCC.ts'
import {
  AXIS_MODE_MAX,
  MIDI_CHANNEL_MAX,
  MIDI_DATA_MAX,
  PLAY_MODE_MAX,
  QUANTIZE_MAX,
  SEQ_STEPS_MAX,
  SPREAD_MAX,
  TRANSPOSE_MAX,
  TRANSPOSE_MIN,
  TUNING_MAX,
  TUNING_MIN,
} from '../src/utils/settingsLimits.gen.ts'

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
    cc: MOD_W_CC,
    msg: `CC${MOD_W_CC} (mod wheel)`,
    msgEs: `CC${MOD_W_CC} (rueda de modulación)`,
    effect: 'Morph blend W (holds the knob until it moves again)',
    es: 'Mueve la perilla PATCH (la retiene hasta que la perilla se mueva)',
  },
  {
    cc: MOD_X_CC,
    msg: `CC${MOD_X_CC} / CC${MOD_Y_CC} / CC${MOD_Z_CC}`,
    effect: 'Modulation X / Y / Z (holds the jack+trimmer per axis)',
    es: 'Mueven los ejes X / Y / Z (cada uno retiene su jack y trimmer)',
  },
  {
    cc: GLOBAL_LFO_CC,
    msg: `CC${GLOBAL_LFO_CC}`,
    effect: 'LFO rate, live (unless the LFO is bound to a modulator)',
    es: 'Velocidad del LFO, en vivo (salvo que el LFO esté asignado a un eje)',
  },
  {
    cc: PEDAL_CC,
    msg: `CC${PEDAL_CC} (sustain)`,
    msgEs: `CC${PEDAL_CC} (pedal)`,
    effect: `Pedal: down from ${PEDAL_DOWN_MIN}; releasing keeps only keys still held down`,
    es: `Pedal: abajo desde ${PEDAL_DOWN_MIN}; al soltarlo quedan sólo las teclas todavía apretadas`,
  },
  {
    cc: ALL_SOUND_OFF_CC,
    msg: `CC${ALL_SOUND_OFF_CC} (all sound off)`,
    effect: 'Panic + SEQ re-sync to the downbeat',
    es: 'Pánico: corta todo y resincroniza el SEQ',
  },
  {
    cc: ALL_NOTES_OFF_CC,
    msg: `CC${ALL_NOTES_OFF_CC} (all notes off)`,
    effect: 'Releases notes (respects the pedal)',
    es: 'Suelta las notas (respeta el pedal)',
  },
].map((r) => ({ msgEs: r.msg, ...r }))
const L = []
const p = (s = '') => L.push(s)

const PLAY_MODES = Object.keys(PlayModeEnum).filter((k) => Number.isNaN(+k))
if (PLAY_MODES.length !== PLAY_MODE_MAX + 1)
  throw new Error(
    `gen-midi-chart: ${PLAY_MODES.length} play modes in enums.ts, the firmware has ${PLAY_MODE_MAX + 1}`,
  )
const listed = (names, sep) => names.map((n, i) => `${i} ${n}`).join(sep)

const NAMES = {
  pm: `Play mode (${listed(PLAY_MODES, ' / ')})`,
  lb: 'LED brightness',
  tr: 'Transpose (64 = center)',
  tu: 'Tuning (64 = center)',
  rc: `MIDI receive channel (0-${MIDI_CHANNEL_MAX - 1} = ch 1-${MIDI_CHANNEL_MAX}, ${MIDI_CHANNEL_MAX} = OMNI)`,
  stp: 'Sequencer steps',
  portamento: 'Unused by this firmware',
  vs: 'Velocity sensitivity',
  pbu: 'Pitch bend range up (semitones)',
  pbd: 'Pitch bend range down (semitones)',
  mmx: `Modulation mode X (${listed(MOD_MODE_NAMES, ' / ')})`,
  mmy: `Modulation mode Y (${listed(MOD_MODE_NAMES, ' / ')})`,
  mmz: `Modulation mode Z (${listed(MOD_MODE_NAMES, ' / ')})`,
  qz: `Quantize (0 off / 1 chromatic / 2-${QUANTIZE_MAX} scales)`,
  sp: `Spread: voices on the same note detune up to ±N cents (0 off, max ${SPREAD_MAX})`,
  mopt: 'Morph options, one byte: zone, algorithm switch, keep, MUL/DT/FB (see the Morph section)',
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
  pm: `Play mode (${listed(PLAY_MODES, ' · ')})`,
  lb: 'Brillo del LED',
  tr: 'Transpose (64 = sin corrimiento)',
  tu: 'Afinación fina (64 = centro)',
  rc: `Canal de recepción (0-${MIDI_CHANNEL_MAX - 1} = canal 1-${MIDI_CHANNEL_MAX}, ${MIDI_CHANNEL_MAX} = OMNI)`,
  stp: 'Pasos del secuenciador',
  portamento: 'Sin uso en este firmware',
  vs: 'Sensibilidad a la velocity',
  pbu: 'Pitch bend hacia arriba (semitonos)',
  pbd: 'Pitch bend hacia abajo (semitonos)',
  mmx: `Modo del eje X (${listed(MOD_MODE_NAMES, ' · ')})`,
  mmy: `Modo del eje Y (${listed(MOD_MODE_NAMES, ' · ')})`,
  mmz: `Modo del eje Z (${listed(MOD_MODE_NAMES, ' · ')})`,
  qz: `Cuantizador (0 apagado · 1 cromático · 2-${QUANTIZE_MAX} escalas)`,
  sp: `Spread: las voces en la misma nota se abren hasta ±N cents (0 apagado, máximo ${SPREAD_MAX})`,
  mopt: 'Opciones de morph, un byte: zona, cambio de algoritmo, conservar, MUL/DT/FB (ver la sección Morph)',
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
const paramCCs = patch.flatMap((r) => [r.ccA, r.ccB])
const PATCH_CHANNELS = 2 * CHANNELS_COUNT
p('# CV2612 — MIDI Implementation Chart')
p()
p('> Generated from the editor source (`scripts/gen-midi-chart.mjs`) — the')
p('> same tables the editor uses on the wire. Do not edit by hand.')
p()
p('## Channel map')
p()
p('| Channel | Role |')
p('|---|---|')
p(
  `| 1-${PATCH_CHANNELS} | Patch params: channels 1-${CHANNELS_COUNT} = scenes A/B, ${CHANNELS_COUNT + 1}-${PATCH_CHANNELS} = scenes C/D |`,
)
p(
  '| receive channel (or OMNI) | Notes, bend, performance CCs — voice allocation is per play mode |',
)
const ccSpan = (ccs) => `CC ${Math.min(...ccs)}-${Math.max(...ccs)}`
const commandCCs = Object.values(MidiCommands).filter(
  (v) => typeof v === 'number',
)
p(
  `| ${SETTINGS_CHANNEL + 1} | Settings (${ccSpan(Object.values(SETTING_PARAM_MIDI_CC))}) |`,
)
p(`| ${COMMANDS_CHANNEL + 1} | Commands (${ccSpan(commandCCs)}) |`)
if (
  PATCH_CHANNELS >= SETTINGS_CHANNEL ||
  COMMANDS_CHANNEL !== SETTINGS_CHANNEL + 1
)
  throw new Error(
    'gen-midi-chart: patch, settings and commands channels no longer leave one unassigned span',
  )
p(`| ${PATCH_CHANNELS + 1}-${SETTINGS_CHANNEL} | Unassigned |`)
p()
p(
  `> **⚠ Channel 1 warning:** CCs ${Math.min(...paramCCs)}-${Math.max(...paramCCs)} on channels 1-${PATCH_CHANNELS} EDIT the patch in`,
)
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

p(`## Settings — channel ${SETTINGS_CHANNEL + 1}`)
p()
p('| CC | Setting | Range |')
p('|---|---|---|')
// effective ranges the firmware clamps to (values above are ignored/clamped)
// what the module accepts (clamp_settings, via settingsLimits.gen.ts); unlisted ones take any CC value
const MODULE_RANGE = {
  pm: [0, PLAY_MODE_MAX],
  rc: [0, MIDI_CHANNEL_MAX],
  mmx: [0, AXIS_MODE_MAX],
  mmy: [0, AXIS_MODE_MAX],
  mmz: [0, AXIS_MODE_MAX],
  tr: [TRANSPOSE_MIN, TRANSPOSE_MAX],
  tu: [TUNING_MIN, TUNING_MAX],
  stp: [0, SEQ_STEPS_MAX],
  qz: [0, QUANTIZE_MAX],
  sp: [0, SPREAD_MAX],
  mopt: [0, Math.max(...MORPH_OPTS_VALID)],
}
// settings whose valid values are not the whole range
const SPARSE = {
  mopt: [
    'only the codes the Morph section builds',
    'sólo los códigos que arma la sección Morph',
  ],
}
const settingRange = (id) => {
  const [min, max] = MODULE_RANGE[id] ?? [0, MIDI_DATA_MAX]
  const ui = getParamMeta(id)
  if (ui.min < min || ui.max > max)
    throw new Error(
      `gen-midi-chart: the editor offers ${id} ${ui.min}-${ui.max}, the module takes ${min}-${max}`,
    )
  const full = min === 0 && max === MIDI_DATA_MAX
  const out = ENUM_SETTINGS.includes(id)
    ? [
        'out of range: ignored, keeps the previous value',
        'otro valor se ignora',
      ]
    : full
      ? null
      : ['clamped', 'se recorta']
  const steps =
    id === 'stp' ? ['steps played = value+1', 'pasos = valor + 1'] : null
  const notes = [steps, SPARSE[id], out].filter(Boolean)
  const say = (k) =>
    `${min}-${max}${notes.length ? ` (${notes.map((n) => n[k]).join('; ')})` : ''}`
  return { range: say(0), rangeEs: say(1) }
}
const settings = Object.values(SettingParamEnum).map((id) => ({
  id,
  cc: getParamMidiCc(id, 0, 0, 0).cc,
  ...settingRange(id),
  es: es(id),
}))
for (const s of settings) p(`| ${s.cc} | ${NAMES[s.id] ?? s.id} | ${s.range} |`)
p()

p(`## Patch parameters — channels 1-${PATCH_CHANNELS}`)
p()
p('Value scaling: each parameter uses its native bit depth, left-aligned in')
p('the 7-bit CC value (`value = param << (7 - bits)`).')
p()
p('| CC (scene A/C) | CC (scene B/D) | Parameter | Bits | Range |')
p('|---|---|---|---|---|')
for (const r of patch)
  p(
    `| ${r.ccA} | ${r.ccB} | ${r.opDigit === null ? '' : `Op${r.opDigit} `}${NAMES[r.id] ?? r.id} | ${r.bits} | 0-${r.max} |`,
  )
p()

p(`## Commands — channel ${COMMANDS_CHANNEL + 1}`)
p()
p('| CC | Command | Value |')
p('|---|---|---|')
const CMD_DESC = {
  BIND_X: [
    'Bind/unbind parameter to X',
    `${PARAM_INDEX_HI}+index binds, index unbinds`,
    'Asignar o desasignar un parámetro a X',
    `${PARAM_INDEX_HI}+índice asigna, índice desasigna`,
  ],
  BIND_Y: ['Bind/unbind parameter to Y', 'idem', 'Ídem, a Y', 'ídem'],
  BIND_Z: ['Bind/unbind parameter to Z', 'idem', 'Ídem, a Z', 'ídem'],
  SET_SEQ_STEP_ON: [
    'Sequencer step on',
    `voice*${SEQ_STEP_SLOTS} + step`,
    'Prender un paso del secuenciador',
    `voz*${SEQ_STEP_SLOTS} + paso`,
  ],
  SET_SEQ_STEP_OFF: [
    'Sequencer step off',
    `voice*${SEQ_STEP_SLOTS} + step`,
    'Apagar un paso del secuenciador',
    `voz*${SEQ_STEP_SLOTS} + paso`,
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
    `1-${CAL_STEP_CAPTURE_RESTS - 1} span capture, ${CAL_STEP_CAPTURE_RESTS} rest capture, 0 exit`,
    'Paso de calibración',
    `1-${CAL_STEP_CAPTURE_RESTS - 1} captura de rango, ${CAL_STEP_CAPTURE_RESTS} reposos, 0 sale`,
  ],
  TOGGLE_DEBUG: [
    'Telemetry stream toggle',
    '0 = off, else on',
    'Telemetría prendida / apagada',
    '0 = apagada, otro = prendida',
  ],
  SEND_CRC32_CHUNK: [
    `Sync check, ${CRC32_CHUNKS} nibbles`,
    `(index<<${CRC32_CHUNK_BITS}) | nibble, low first`,
    'Chequeo de sincronía con el editor',
    `(índice<<${CRC32_CHUNK_BITS}) | nibble, el bajo primero`,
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
