// The firmware's DAW recall fixtures: the .mid the patch and instrument rows download, for the
// rich vector patch and two factory bank slots (the slot is in the file name).
// node --experimental-transform-types scripts/gen-recall-clip.mjs <cv2612_fw>/test/fixtures
import { writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { DEFAULT_BANK } from '../src/utils/defaultBank.gen.ts'
import {
  encodeRecallClip,
  instrumentRecallMessages,
  patchRecallMessages,
} from '../src/utils/recallClip.ts'
import { FACTORY_SOUNDS } from './factory-bank.mjs'
import { state } from './vector-states.mjs'

const RECALL_FIXTURE_SLOTS = [16, 41]

const outdir = process.argv[2]
const files = [
  [
    'editor_recall_patch.mid',
    encodeRecallClip(patchRecallMessages(state(true).patches[0]), 'rich'),
  ],
  ...RECALL_FIXTURE_SLOTS.map((slot) => {
    const name = DEFAULT_BANK[slot]
    const sound = FACTORY_SOUNDS.find((s) => s.name === name)
    if (!sound) throw new Error(`bank slot ${slot}: no factory sound "${name}"`)
    const { name: _n, ...inst } = sound
    return [
      `editor_recall_instrument_${slot}.mid`,
      encodeRecallClip(instrumentRecallMessages(inst), name),
    ]
  }),
]
for (const [file, bytes] of files) {
  console.log(`${file}: ${bytes.length} bytes`)
  if (outdir) writeFileSync(join(outdir, file), bytes)
}
