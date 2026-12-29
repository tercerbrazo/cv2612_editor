// The MIDI chart strings fw-data carries in Spanish (the firmware writes them), in English.
export const FW_EN = {
  "Note on/off":
    "Note on/off",
  "Tocan según el play mode, con velocity":
    "Play according to the play mode, with velocity",
  "Pitch bend":
    "Pitch bend",
  "Según el rango de bend de los settings, sobre la nota ya cuantizada":
    "Following the bend range in the settings, on the already quantized note",
  "CC1 (rueda de modulación)":
    "CC1 (mod wheel)",
  "Mueve la perilla PATCH (la retiene hasta que la perilla se mueva)":
    "Moves the PATCH knob (holds it until the knob moves)",
  "Mueven los ejes X / Y / Z (cada uno retiene su jack y trimmer)":
    "Move the X / Y / Z axes (each one holds its jack and trimmer)",
  "Velocidad del LFO, en vivo (salvo que el LFO esté asignado a un eje)":
    "LFO rate, live (unless the LFO is bound to an axis)",
  "CC64 (pedal)":
    "CC64 (pedal)",
  "Pedal: abajo desde 64; al soltarlo quedan sólo las teclas todavía apretadas":
    "Pedal: down from 64; on release only the keys still held remain",
  "CC120 (all sound off)":
    "CC120 (all sound off)",
  "Pánico: corta todo y resincroniza el SEQ":
    "Panic: cuts everything and resyncs SEQ",
  "CC123 (all notes off)":
    "CC123 (all notes off)",
  "Suelta las notas (respeta el pedal)":
    "Releases the notes (respects the pedal)",
  "Play mode (0 MONO · 1 DUO · 2 TRIO · 3 CHORD · 4 SEQ · 5 RAND · 6 POLY)":
    "Play mode (0 MONO · 1 DUO · 2 TRIO · 3 CHORD · 4 SEQ · 5 RAND · 6 POLY)",
  "0-6 (otro valor se ignora)":
    "0-6 (other values are ignored)",
  "Brillo del LED":
    "LED brightness",
  "Transpose (64 = sin corrimiento)":
    "Transpose (64 = no shift)",
  "16-112 (se recorta)":
    "16-112 (clipped)",
  "Afinación fina (64 = centro)":
    "Fine tuning (64 = center)",
  "32-96 (se recorta)":
    "32-96 (clipped)",
  "Canal de recepción (0-15 = canal 1-16, 16 = OMNI)":
    "Receive channel (0-15 = channel 1-16, 16 = OMNI)",
  "0-16 (otro valor se ignora)":
    "0-16 (other values are ignored)",
  "Pasos del secuenciador":
    "Sequencer steps",
  "0-15 (pasos = valor + 1; se recorta)":
    "0-15 (steps = value + 1; clipped)",
  "Sin uso en este firmware":
    "Unused in this firmware",
  "Sensibilidad a la velocity":
    "Velocity sensitivity",
  "Pitch bend hacia arriba (semitonos)":
    "Pitch bend up (semitones)",
  "Pitch bend hacia abajo (semitonos)":
    "Pitch bend down (semitones)",
  "Modo del eje X (0 OVERRIDE · 1 MORPH · 2 PATCH+CV)":
    "X axis mode (0 OVERRIDE · 1 MORPH · 2 PATCH+CV)",
  "0-2 (otro valor se ignora)":
    "0-2 (other values are ignored)",
  "Modo del eje Y (0 OVERRIDE · 1 MORPH · 2 PATCH+CV)":
    "Y axis mode (0 OVERRIDE · 1 MORPH · 2 PATCH+CV)",
  "Modo del eje Z (0 OVERRIDE · 1 MORPH · 2 PATCH+CV)":
    "Z axis mode (0 OVERRIDE · 1 MORPH · 2 PATCH+CV)",
  "Cuantizador (0 apagado · 1 cromático · 2-7 escalas)":
    "Quantizer (0 off · 1 chromatic · 2-7 scales)",
  "0-7 (se recorta)":
    "0-7 (clipped)",
  "Spread: las voces en la misma nota se abren hasta ±N cents (0 apagado, máximo 31)":
    "Spread: voices on the same note fan out up to ±N cents (0 off, maximum 31)",
  "0-31 (se recorta)":
    "0-31 (clipped)",
  "Opciones de morph, un byte: zona, cambio de algoritmo, conservar, MUL/DT/FB (ver la sección Morph)":
    "Morph options, one byte: zone, algorithm switch, keep, MUL/DT/FB (see the Morph section)",
  "0-74 (sólo los códigos que arma la sección Morph; otro valor se ignora)":
    "0-74 (only the codes the Morph section builds; other values are ignored)",
  "LFO de la escena":
    "Scene LFO",
  "Salidas OUT 1 / OUT 2 (escribe las cuatro escenas a la vez)":
    "OUT 1 / OUT 2 outputs (writes all four scenes at once)",
  "Algoritmo":
    "Algorithm",
  "Feedback":
    "Feedback",
  "Cuánto trémolo toma del LFO":
    "How much tremolo it takes from the LFO",
  "Cuánto vibrato toma del LFO":
    "How much vibrato it takes from the LFO",
  "Ataque":
    "Attack",
  "Primera caída":
    "First decay",
  "Nivel de sustain":
    "Sustain level",
  "Segunda caída":
    "Second decay",
  "Release":
    "Release",
  "Volumen (al revés: 0 es el máximo)":
    "Volume (reversed: 0 is the loudest)",
  "Multiplier":
    "Multiplier",
  "Detune":
    "Detune",
  "Rate scaling":
    "Rate scaling",
  "El LFO le mueve el volumen":
    "The LFO moves its volume",
  "Asignar o desasignar un parámetro a X":
    "Bind or unbind a parameter to X",
  "64+índice asigna, índice desasigna":
    "64+index binds, index unbinds",
  "Ídem, a Y":
    "Same, to Y",
  "ídem":
    "same",
  "Ídem, a Z":
    "Same, to Z",
  "Prender un paso del secuenciador":
    "Turn a sequencer step on",
  "voz*16 + paso":
    "voice*16 + step",
  "Apagar un paso del secuenciador":
    "Turn a sequencer step off",
  "Guardar todo en la memoria":
    "Save everything to memory",
  "cualquiera":
    "any",
  "Borrar la secuencia":
    "Clear the sequence",
  "Borrar todas las asignaciones":
    "Clear all bindings",
  "Paso de calibración":
    "Calibration step",
  "1-8 captura de rango, 9 reposos, 0 sale":
    "1-8 range capture, 9 rests, 0 exits",
  "Telemetría prendida / apagada":
    "Telemetry on / off",
  "0 = apagada, otro = prendida":
    "0 = off, other = on",
  "Chequeo de sincronía con el editor":
    "Sync check with the editor",
  "(índice<<4) | nibble, el bajo primero":
    "(index<<4) | nibble, low one first",
  "Devolverle W a la perilla (sin salto)":
    "Give W back to the knob (no jump)",
}
