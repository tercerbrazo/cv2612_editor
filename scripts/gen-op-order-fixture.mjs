// The firmware's operator-order fixture: a real sync whose every operator and channel parameter
// differs per operator and per voice, with the registers the editor's emulator writes for it.
// node --experimental-transform-types scripts/gen-op-order-fixture.mjs <cv2612_fw>/test/fixtures
import { writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { channelWrites } from '../src/audio/ym2612.js'
import { CHANNEL_PARAMS, OPERATOR_PARAMS } from '../src/enums.ts'
import { getParamMeta } from '../src/utils/paramsHelpers.ts'
import { buildStateMessages } from '../src/utils/syncMessages.ts'
import { state } from './vector-states.mjs'

const outdir = process.argv[2]
// configs that disagree in every field: the edges catch a field spilling into its neighbour
const CONFIGS = [
  ['zeros', () => 0],
  ['max', (max) => max],
  ['alternate', (max, v, o, k) => ((v + o + k) % 2 ? max : 0)],
  ['alternate-2', (max, v, o, k) => ((v + o + k) % 2 ? 0 : max)],
  ['distinct', (max, v, o, k) => (v * 5 + k * 7 + o * 11 + 3) % (max + 1)],
  ...[1, 2, 3, 4, 5, 6].map((seed) => {
    let a = seed * 0x9e3779b1
    const rnd = () => {
      a = (a + 0x6d2b79f5) >>> 0
      let t = a
      t = Math.imul(t ^ (t >>> 15), t | 1)
      t ^= t + Math.imul(t ^ (t >>> 7), t | 61)
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296
    }
    return [`random-${seed}`, (max) => Math.floor(rnd() * (max + 1))]
  }),
]

const blocks = CONFIGS.map(([name, value]) => {
  const st = state(false)
  // no velocity attenuation, so TL reaches the chip as written
  st.settings.vs = 0
  const voices = Array.from({ length: 6 }, (_, v) => ({
    ...Object.fromEntries(
      CHANNEL_PARAMS.map((p, k) => [p, value(getParamMeta(p).max, v, 4, k)]),
    ),
    operators: [0, 1, 2, 3].map((o) =>
      Object.fromEntries(
        OPERATOR_PARAMS.map((p, k) => [p, value(getParamMeta(p).max, v, o, k)]),
      ),
    ),
  }))
  const lfo = value(getParamMeta('lfo').max, 0, 5, 0)
  for (const p of Object.values(st.patches))
    for (const s of p.scenes) {
      s.lfo = lfo
      s.channels.forEach((c, v) => {
        Object.assign(c, structuredClone(voices[v]))
      })
    }
  const bytes = buildStateMessages(st).flatMap(([ch, cc, val]) => [
    0xb0 + (ch & 15),
    cc & 127,
    val & 127,
  ])
  // 0x22 as Nuked reads it: bit 3 enables, bits 2-0 pick the rate; lfo 0 is "off"
  const lfoWrite = [0, 0x22, lfo ? 8 | lfo : 0]
  const expect = [
    lfoWrite,
    ...voices.flatMap((inst, v) => channelWrites(inst, v)),
  ].map(
    ([part, reg, val]) =>
      `# expect ${part} ${reg.toString(16)} ${val.toString(16)}`,
  )
  return `# config ${name}\n${expect.join('\n')}\n${bytes.map((b) => b.toString(16).padStart(2, '0')).join('')}\n`
})
const file = join(outdir ?? '.', 'editor_op_order.hex')
writeFileSync(
  file,
  `# editor syncs, one per "# config", every operator and channel parameter set per config, operator\n# and voice; expect = the editor emulator's register writes (part reg value). regenerate:\n# node --experimental-transform-types scripts/gen-op-order-fixture.mjs <this dir> (cv2612_editor repo)\n${blocks.join('')}`,
)
console.log(
  `ok - ${file}: ${CONFIGS.length} configs x (LFO + 6 voices x 26 registers)`,
)
