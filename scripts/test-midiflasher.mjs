/*
 * Tests for flashing over MIDI (src/utils/midiFlasher.ts) and the
 * ISP fuse planning (src/utils/ispFlasher.ts).
 * The golden vector comes from cv2612_fw bootloader/fw2syx.py, whose frames
 * the bootloader accepts in simulation: byte equality here = same protocol.
 */
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { NOT_OWNER, tabOwner } from '../src/tab-owner.ts'
import {
  BOOT_LED_DONE,
  BOOT_LED_PAGE_ODD,
  BOOT_LED_WAITING,
  BOOT_LOCK_BITS,
  BOOT_START,
} from '../src/utils/bootProtocol.gen.ts'
import {
  FLASH_SIZE,
  hasBootloader,
  PAGE,
  pagesToWrite,
  planHfuse,
  READ_HFUSE,
  READ_LOCK,
  universalCmd,
  WRITE_HFUSE,
  WRITE_LOCK,
} from '../src/utils/ispFlasher.ts'
import {
  appImage,
  BYTE_MS,
  ENTER_WAIT_MS,
  enterBootloader,
  enterBootloaderMsg,
  expectedLed,
  FRAME_GAP_MS,
  flashOverMidi,
  hexToFrames,
  openSysexOutput,
  PACE,
} from '../src/utils/midiFlasher.ts'

let passed = 0
const ok = (name) => {
  passed++
  console.log(`ok - ${name}`)
}
const fixture = (f) => new URL(`./fixtures/${f}`, import.meta.url)

{
  const frames = hexToFrames(readFileSync(fixture('boot-vector.hex'), 'utf8'))
  const golden = readFileSync(fixture('boot-vector.syx'))
  const ours = Buffer.from(frames.flat())
  assert.ok(golden.length > 0, 'golden vector is empty')
  assert.equal(ours.length, golden.length, 'stream length differs from fw2syx')
  assert.ok(ours.equals(golden), 'stream bytes differ from fw2syx')
  const starts = frames.map((f) => f[0])
  assert.ok(
    starts.every((b) => b === 0xf0) && frames.every((f) => f.at(-1) === 0xf7),
  )
  assert.ok(
    frames.flat().every((b) => b < 0x80 || b === 0xf0 || b === 0xf7),
    '8-bit data byte',
  )
  ok(
    `hexToFrames == fw2syx golden vector (${frames.length} frames, ${golden.length} B)`,
  )
}

{
  const mem = new Uint8Array(FLASH_SIZE).fill(0xff)
  mem.set([1, 2, 3], 0)
  mem.set([9, 9], BOOT_START + 4) // bootloader bytes: must not reach the MIDI stream
  const app = appImage(mem)
  assert.equal(
    app.length,
    3,
    'app part stops at the last data byte below BOOT_START',
  )
  assert.equal(hasBootloader(mem), true)
  mem.fill(0xff, BOOT_START)
  assert.equal(hasBootloader(mem), false)
  ok('appImage drops the boot section and trailing 0xFF; hasBootloader')
}

{
  const sent = []
  const sleeps = []
  const frames = [
    [0xf0, 1, 2, 0xf7],
    [0xf0, 3, 0xf7],
  ]
  await flashOverMidi(
    { send: (d) => sent.push(d) },
    frames,
    () => {},
    async (ms) => sleeps.push(ms),
  )
  const golden = [...readFileSync(fixture('boot-enter.syx'))]
  assert.deepEqual(
    sent[0],
    golden,
    "first message is the firmware's entry SysEx (fw2syx.enter_message)",
  )
  assert.deepEqual(sent[0], enterBootloaderMsg())
  assert.deepEqual(sent.slice(1), frames, 'frames in order, unmodified')
  assert.equal(sleeps[0], ENTER_WAIT_MS)
  assert.ok(PACE > 1, 'never faster than the wire')
  assert.ok(FRAME_GAP_MS >= 40, 'gap after F7 below the 40 ms vendors use')
  for (const [i, f] of frames.entries())
    assert.ok(
      sleeps[i + 1] >= f.length * BYTE_MS + FRAME_GAP_MS,
      `frame ${i} paced below wire time + gap`,
    )
  ok(
    'flashOverMidi: entry SysEx, wait, frames paced at >= wire time + gap after F7',
  )
}

{
  assert.equal(
    planHfuse(0xde, true),
    0xdc,
    'old 256-word boot -> 512-word, BOOTRST on',
  )
  assert.equal(planHfuse(0xd9, true), 0xdc, 'only bits 2..0 change')
  assert.equal(planHfuse(0xd6, true), 0xd4, 'EESAVE and the rest are kept')
  assert.equal(
    planHfuse(0xdc, false),
    0xdd,
    'app-only image: BOOTRST off, reset at 0x0000',
  )
  assert.equal(planHfuse(0xdf, false), 0xdf)
  assert.throws(() => planHfuse(0xfc, true), /refusing/, 'SPIEN unprogrammed')
  assert.throws(() => planHfuse(0x5c, true), /refusing/, 'RSTDISBL programmed')
  ok('planHfuse: BOOTSZ/BOOTRST only, refuses ISP-killing fuses')
}

{
  assert.deepEqual(
    universalCmd(...READ_HFUSE),
    [0x56, 0x58, 0x08, 0x00, 0x00, 0x20],
  )
  assert.deepEqual(
    universalCmd(...WRITE_HFUSE(0xdc)),
    [0x56, 0xac, 0xa8, 0x00, 0xdc, 0x20],
  )
  assert.deepEqual(
    universalCmd(...READ_LOCK),
    [0x56, 0x58, 0x00, 0x00, 0x00, 0x20],
  )
  assert.deepEqual(
    universalCmd(...WRITE_LOCK(BOOT_LOCK_BITS)),
    [0x56, 0xac, 0xe0, 0x00, 0xef, 0x20],
  )
  ok('fuse/lock UNIVERSAL bytes match the datasheet instruction set')
}

{
  const mem = new Uint8Array(FLASH_SIZE).fill(0xff)
  mem[5] = 0
  mem[3 * PAGE] = 0
  mem[BOOT_START] = 0
  assert.deepEqual(pagesToWrite(mem, FLASH_SIZE), [0, 3 * PAGE, BOOT_START])
  ok('pagesToWrite skips erased pages')
}

{
  // midi_boot.c, as the simulated bootloader showed it for a 229-frame upload
  const W = BOOT_LED_WAITING,
    O = BOOT_LED_PAGE_ODD
  assert.deepEqual(
    [0, 1, 2, 3, 4].map((d) => expectedLed(d, 229)),
    [W, W, O, W, O],
  )
  assert.equal(expectedLed(228, 229), O)
  assert.equal(expectedLed(229, 229), BOOT_LED_DONE)
  ok(
    'expectedLed: blue while waiting, then blue/cyan per page, green on commit',
  )
}

{
  const sent = []
  const out = { send: (d) => sent.push(d) }
  const sleeps = []
  await enterBootloader(out, async (ms) => void sleeps.push(ms))
  assert.deepEqual(sent, [enterBootloaderMsg()])
  assert.deepEqual(sleeps, [ENTER_WAIT_MS])
  ok('enterBootloader sends only the entry message, then waits for the reset')
}

{
  const port = { state: 'connected', send() {} }
  const asked = []
  Object.defineProperty(globalThis, 'navigator', {
    configurable: true,
    value: {
      requestMIDIAccess: async (opts) => {
        asked.push(opts)
        return {
          outputs: new Map([
            ['usb-1', port],
            ['gone', { ...port, state: 'disconnected' }],
          ]),
        }
      },
    },
  })
  const refusal = (id) =>
    openSysexOutput(id).then(
      () => assert.fail(`${id}: opened`),
      (e) => e.message,
    )
  tabOwner.owns = false
  assert.equal(await refusal('usb-1'), NOT_OWNER)
  assert.deepEqual(
    asked,
    [],
    'a tab that does not own the editor asked for SysEx',
  )
  tabOwner.owns = true
  assert.equal(await refusal(''), 'pick a MIDI output first')
  assert.equal(await refusal('gone'), 'selected MIDI output is not connected')
  assert.equal(await refusal('absent'), 'selected MIDI output is not connected')
  assert.equal(await openSysexOutput('usb-1'), port)
  assert.ok(
    asked.every((o) => o.sysex === true),
    'SysEx asked without sysex',
  )
  ok(
    'openSysexOutput: only the owning tab, only a connected output, with SysEx',
  )
}

console.log(`\n${passed} passed`)
