// The firmware's test/fixtures/editor_bank_image.hex: user banks as the module receives them.
// node --experimental-transform-types scripts/gen-bank-image-fixture.mjs <cv2612_fw>/test/fixtures
import { writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { channelWrites } from '../src/audio/ym2612.js'
import { BANK_LR, findBank, withUserBank } from '../src/flasher/bank.ts'
import { BANK_HEADER_LEN } from '../src/utils/bootProtocol.gen.ts'
import { CHANNEL_T_LEN, encodeChannel } from '../src/utils/channelBytes.ts'
import { memToFrames } from '../src/utils/midiFlasher.ts'
import { INIT_INSTRUMENT_ID } from '../src/utils/persist.ts'
import {
  BANK_CASES,
  baseImage,
  defaultIds,
  expectedSlots,
  firmware,
  userLibrary,
} from './bank-cases.mjs'
import { syxToFlash } from './syx-decode.mjs'

const outdir = process.argv[2]
if (!outdir) {
  console.error('usage: gen-bank-image-fixture.mjs <cv2612_fw>/test/fixtures')
  process.exit(2)
}
const hex2 = (b) => b.toString(16).padStart(2, '0')
const record = (addr, bytes) => {
  const b = [bytes.length, addr >> 8, addr & 255, 0, ...bytes]
  return `:${[...b, (256 - (b.reduce((a, c) => a + c, 0) & 255)) & 255].map(hex2).join('')}`.toUpperCase()
}

const base = baseImage()
const sounds = new Map() // channel_t hex -> voice 0 registers
const blocks = BANK_CASES.map(([name, bank]) => {
  const img = withUserBank(
    base,
    bank,
    defaultIds,
    userLibrary,
    INIT_INSTRUMENT_ID,
  )
  const flash = syxToFlash(memToFrames(img.mem))
  const { data, capacity } = findBank(flash)
  const from = data - BANK_HEADER_LEN
  const to = data + capacity * CHANNEL_T_LEN
  const slots = expectedSlots(bank).map((e) => {
    const bytes = encodeChannel(e.instrument, BANK_LR).map(hex2).join('')
    sounds.set(bytes, channelWrites(e.instrument, 0))
    return `# slot ${bytes} ${e.name.replace(/\s+/g, ' ').slice(0, 40)}`
  })
  const records = []
  for (let a = from; a < to; a += 16)
    records.push(record(a, [...flash.slice(a, Math.min(a + 16, to))]))
  return [
    `# case ${name.replace(/\s+/g, '_')} ${bank.size}`,
    ...slots,
    ...records,
  ].join('\n')
})
const regs = [...sounds].map(
  ([bytes, w]) =>
    `# regs ${bytes} ${w.map(([p, r, v]) => `${p}:${hex2(r)}:${hex2(v)}`).join(' ')}`,
)
const file = join(outdir, 'editor_bank_image.hex')
writeFileSync(
  file,
  `# user banks written by the editor into ${firmware.file} and decoded from its MIDI update: per case
# the bank region (Intel HEX), each dial position's channel_t, and per sound the registers the
# editor's emulator writes for voice 0 (part:reg:value). regenerate (cv2612_editor repo):
# node --experimental-transform-types scripts/gen-bank-image-fixture.mjs <this dir>
${regs.join('\n')}
${blocks.join('\n')}
`,
)
console.log(
  `ok - ${file}: ${BANK_CASES.length} banks, ${sounds.size} distinct sounds`,
)
