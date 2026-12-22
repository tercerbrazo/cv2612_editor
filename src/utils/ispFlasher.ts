// STK500v1 flasher over Web Serial: host -> Arduino Uno (ArduinoISP @38400)
// -> ATmega328PB over ICSP. Mirrors avrdude/ArduinoISP: a SET_DEVICE with
// pagesize=128 enables page-mode commits (byte-mode is ~10x slower).
//
// The caller owns the port (opened at 38400 by the monitor) and MUST stop the
// telemetry read loop first: flashing needs exclusive reader+writer plus
// setSignals() for the DTR reset that restarts the Uno into ArduinoISP.

import {
  BOARD_EFUSE,
  BOARD_HFUSE_BOOTRST,
  BOARD_HFUSE_EESAVE,
  BOARD_HFUSE_RSTDISBL,
  BOARD_HFUSE_SPIEN,
  BOARD_LFUSE,
  BOOT_HFUSE_BITS,
  BOOT_HFUSE_MASK,
  BOOT_LOCK_BITS,
  BOOT_PAGE_SIZE,
  BOOT_STAMP_PREFIX,
  BOOT_START,
  ISP_FUSES,
} from './bootProtocol.gen.ts'
import {
  CAL_MAGIC,
  CAL_MAGIC_ADDRESS,
  CALIBRATION_ADDRESS,
  CALIBRATION_BYTES,
  EEPROM_MAGIC,
  LEGACY_CAL_EEPROM_MAGIC,
  LEGACY_CALIBRATION_ADDRESS,
  MAGIC_ADDRESS,
  PREV_EEPROM_MAGIC,
} from './eepromLayout.gen.ts'
import { errorText } from './errorText.ts'
import { FW_STAMP_PREFIX } from './firmwareVersion.gen.ts'
import { paceSleep } from './pace.ts'

interface FlashablePort {
  readable: ReadableStream<Uint8Array> | null
  writable: WritableStream<Uint8Array> | null
  setSignals(signals: {
    dataTerminalReady?: boolean
    requestToSend?: boolean
  }): Promise<void>
  getInfo?(): { usbVendorId?: number; usbProductId?: number }
}

export const FLASH_SIZE = 32768
export const PAGE = 128 // 328PB flash page (64 words)
const TARGET_SIGNATURE = '1e9516'
// a valid image is ~29 KB; anything under this is an empty/error fetch
export const MIN_IMAGE_BYTES = 1024
// The firmware reseeds patches/settings when the global magic mismatches; the calibration
// has its own magic past it and must never be touched (layout generated from module.h).
if (MAGIC_ADDRESS + 2 > CALIBRATION_ADDRESS)
  throw new Error('EEPROM layout: the global magic overlaps the calibration')
// ArduinoISP addresses EEPROM by word (start = here * 2): an odd byte address is unreachable
for (const a of [
  MAGIC_ADDRESS,
  CALIBRATION_ADDRESS,
  CAL_MAGIC_ADDRESS,
  LEGACY_CALIBRATION_ADDRESS,
])
  if (a % 2)
    throw new Error(
      `EEPROM layout: address ${a} is odd, ArduinoISP cannot reach it`,
    )

const EOP = 0x20
const INSYNC = 0x14
const OK = 0x10
export const MEM_FLASH = 0x46
export const MEM_EEPROM = 0x45

// Pure stk500 command builders, exported so tests freeze the exact bytes.
// SET_DEVICE carries pagesize=128 (bytes 12-13) and eepromsize=1024 (14-15).
export const SET_DEVICE_CMD: readonly number[] = [
  0x42,
  0x86,
  0,
  0,
  1,
  1,
  1,
  1,
  3,
  0xff,
  0xff,
  0xff,
  0xff,
  0x00,
  0x80,
  0x04,
  0x00,
  0x00,
  0x00,
  0x80,
  0x00,
  EOP,
]
export const loadAddressCmd = (wordAddr: number): number[] => [
  0x55,
  wordAddr & 0xff,
  (wordAddr >> 8) & 0xff,
  EOP,
]
export const progPageCmd = (mem: number, data: number[]): number[] => [
  0x64,
  (data.length >> 8) & 0xff,
  data.length & 0xff,
  mem,
  ...data,
  EOP,
]

// Serial-programming instructions (ATmega328PB datasheet, Serial Programming
// Instruction Set), sent through stk500 UNIVERSAL (0x56).
export const universalCmd = (
  a: number,
  b: number,
  c: number,
  d: number,
): number[] => [0x56, a, b, c, d, EOP]
export type FuseName = keyof typeof ISP_FUSES
const readFuseCmd = (f: FuseName) => [...ISP_FUSES[f].read, 0x00] as const
const writeFuseCmd = (f: FuseName) => (v: number) =>
  [...ISP_FUSES[f].write, v] as const
export const READ_HFUSE = readFuseCmd('hfuse')
export const WRITE_HFUSE = writeFuseCmd('hfuse')
export const READ_LOCK = readFuseCmd('lock')
export const WRITE_LOCK = writeFuseCmd('lock')
export const READ_LFUSE = readFuseCmd('lfuse')
export const WRITE_LFUSE = writeFuseCmd('lfuse')
export const READ_EFUSE = readFuseCmd('efuse')
export const WRITE_EFUSE = writeFuseCmd('efuse')
// lfuse = clock: a virgin 328PB runs at 1 MHz RC; flash+verify still pass over SCK
export const LFUSE_16MHZ_XTAL = BOARD_LFUSE
export const fuseMatches = (f: FuseName, got: number, want: number) =>
  (got & ISP_FUSES[f].mask) === (want & ISP_FUSES[f].mask)

// hfuse for an image: with a bootloader, BOOTSZ/BOOTRST from bootProtocol;
// app-only, BOOTRST unprogrammed so reset starts at 0x0000 as before.
export function planHfuse(current: number, withBootloader: boolean): number {
  if (!(current & BOARD_HFUSE_RSTDISBL) || current & BOARD_HFUSE_SPIEN)
    throw new Error(
      `hfuse 0x${current.toString(16)} has ISP disabled bits: refusing to touch it`,
    )
  return withBootloader
    ? (current & ~BOOT_HFUSE_MASK) | BOOT_HFUSE_BITS
    : current | BOARD_HFUSE_BOOTRST
}

export const hasBootloader = (mem: Uint8Array): boolean =>
  mem.subarray(BOOT_START).some((b) => b !== 0xff)

// Pages with data; chip erase already left the rest at 0xFF.
export function pagesToWrite(mem: Uint8Array, len: number): number[] {
  const pages: number[] = []
  for (let addr = 0; addr < len; addr += PAGE)
    if (mem.subarray(addr, addr + PAGE).some((b) => b !== 0xff))
      pages.push(addr)
  return pages
}

interface FlashResult {
  bytesWritten: number
  pages: number
  seconds: number
  bootloader: boolean
  hfuseBefore: number
  hfuseAfter: number
  lock: number | null
  lfuseBefore: number
  lfuseAfter: number
  efuseBefore: number
  efuseAfter: number
  // the calibration magic was in place before the flash (EEPROM kept, so still is)
  calibrated: boolean
}

// What a failed ICSP run leaves in the module, so the page can say what to do next.
//  untouched:  nothing was erased
//  bootloader: bootloader verified and its fuses set: it powers up blue, a MIDI update finishes it
//  app:        the new firmware runs; a last fuse/lock/EEPROM step failed: flash again to finish
//  needs-icsp: erased without a working bootloader: only another ICSP flash brings it back
export type ChipState = 'untouched' | 'bootloader' | 'app' | 'needs-icsp'
export class IspError extends Error {
  readonly chip: ChipState
  constructor(message: string, chip: ChipState) {
    super(message)
    this.chip = chip
  }
}

type Progress = (phase: string, done: number, total: number) => void

// --- Intel HEX -> flash image (0xFF filled) ---
// Strict: a damaged file throws with its line instead of becoming a wrong image. Text before ':'
// is ignored (as the format says); the end record must come exactly once, last.
const HEX_BYTE = /^[0-9a-f]{2}$/i

export function parseIntelHex(text: string): { mem: Uint8Array; len: number } {
  const mem = new Uint8Array(FLASH_SIZE).fill(0xff)
  let base = 0
  let len = 0
  let ended = 0
  text.split(/\r?\n/).forEach((raw, i) => {
    const at = raw.indexOf(':')
    if (at < 0) return
    const fail = (why: string): never => {
      throw new Error(`.hex line ${i + 1}: ${why}`)
    }
    if (ended) fail('a record after the end-of-file record')
    const digits = raw.slice(at + 1).trimEnd()
    if (digits.length % 2) fail('odd number of hex digits (cut mid-line?)')
    const b: number[] = []
    for (let k = 0; k < digits.length; k += 2) {
      const pair = digits.slice(k, k + 2)
      if (!HEX_BYTE.test(pair)) fail(`not hex: "${pair}"`)
      b.push(parseInt(pair, 16))
    }
    if (b.length < 5) fail('too short for a record')
    const n = b[0]
    if (b.length !== n + 5)
      fail(`says ${n} data bytes, carries ${b.length - 5}`)
    if (b.reduce((s, v) => s + v, 0) & 0xff) fail('checksum mismatch')
    const addr = (b[1] << 8) | b[2]
    const type = b[3]
    const data = b.slice(4, 4 + n)
    switch (type) {
      case 0x00:
        data.forEach((v, k) => {
          const a = base + addr + k
          if (a >= FLASH_SIZE)
            fail(`address 0x${a.toString(16)} is past the end of flash`)
          mem[a] = v
          if (a + 1 > len) len = a + 1
        })
        break
      case 0x01:
        ended = i + 1
        break
      case 0x02:
      case 0x04:
        if (n !== 2) fail(`record type 0${type} needs 2 data bytes`)
        base = ((data[0] << 8) | data[1]) << (type === 0x02 ? 4 : 16)
        break
      case 0x03:
      case 0x05:
        break // start address: meaningless for an AVR image
      default:
        fail(
          `record type ${type.toString(16).padStart(2, '0')} is not Intel HEX`,
        )
    }
  })
  if (!ended)
    throw new Error(
      '.hex has no end-of-file record (truncated download, or not a .hex)',
    )
  return { mem, len }
}

// --- minimal STK500v1 client bound to one open port ---
// replies and the Uno's reboot into ArduinoISP; the simulated-chip tests shrink them
export const ISP_TIMING = {
  replyMs: 2000,
  eraseMs: 3000,
  unoBootMs: 2500,
  pollMs: 3,
  settle: 1,
}

export class Stk500 {
  private port: FlashablePort
  private reader: ReadableStreamDefaultReader<Uint8Array>
  private writer: WritableStreamDefaultWriter<Uint8Array>
  private buf: number[] = []
  private pump: Promise<void>

  constructor(port: FlashablePort) {
    this.port = port
    if (!port.readable || !port.writable)
      throw new Error('serial port is not open')
    this.reader = port.readable.getReader()
    this.writer = port.writable.getWriter()
    this.pump = this.read()
  }
  private async read() {
    try {
      for (;;) {
        const { value, done } = await this.reader.read()
        if (done) break
        if (value) for (const x of value) this.buf.push(x)
      }
    } catch {
      /* cancelled on release */
    }
  }
  // 0: yield to pending reads only (the simulated-chip tests)
  private sleep = (ms: number) => (ms > 0 ? paceSleep(ms) : Promise.resolve())
  private async take(n: number, timeoutMs: number): Promise<number[]> {
    const dl = Date.now() + timeoutMs
    while (this.buf.length < n && Date.now() < dl)
      await this.sleep(ISP_TIMING.pollMs)
    return this.buf.splice(0, Math.min(n, this.buf.length))
  }
  // Drop any stale/late bytes from the previous command before sending the next
  // one — otherwise a slow reply desyncs every command after it (and a
  // backgrounded tab's throttled polling makes that easy to hit).
  private async send(bytes: number[]) {
    this.buf.length = 0
    await this.writer.write(new Uint8Array(bytes))
  }
  private async ok(label: string) {
    const r = await this.take(2, ISP_TIMING.replyMs)
    if (r.length < 2 || r[0] !== INSYNC || r[1] !== OK)
      throw new Error(
        `${label} failed: [${r.map((x) => x.toString(16)).join(' ')}]`,
      )
  }

  // DTR pulse resets the Uno; it boots optiboot (~2s) then runs ArduinoISP.
  async reset() {
    await this.port.setSignals({
      dataTerminalReady: false,
      requestToSend: false,
    })
    await this.sleep(120 * ISP_TIMING.settle)
    await this.port.setSignals({ dataTerminalReady: true, requestToSend: true })
    await this.sleep(50 * ISP_TIMING.settle)
    await this.sleep(ISP_TIMING.unoBootMs)
    this.buf.length = 0
  }
  async pulseReset() {
    await this.port.setSignals({
      dataTerminalReady: false,
      requestToSend: false,
    })
    await this.sleep(50 * ISP_TIMING.settle)
    await this.port.setSignals({ dataTerminalReady: true, requestToSend: true })
    this.buf.length = 0
  }
  // two in-sync answers in a row, each within ms: a bootloader's short listening window
  async syncFast(tries: number, ms: number): Promise<boolean> {
    let inRow = 0
    for (let i = 0; i < tries && inRow < 2; i++) {
      await this.send([0x30, EOP])
      const r = await this.take(2, ms)
      inRow = r[0] === INSYNC && r[1] === OK ? inRow + 1 : 0
    }
    return inRow >= 2
  }
  async sync() {
    for (let i = 0; i < 3; i++) {
      await this.send([0x30, EOP])
      await this.ok('sync')
    }
  }
  async enterProgmode() {
    await this.send([0x50, EOP])
    await this.ok('enter_progmode')
  }
  async leaveProgmode() {
    await this.send([0x51, EOP])
    await this.ok('leave_progmode')
  }
  async readSignature(): Promise<string> {
    await this.send([0x75, EOP])
    const r = await this.take(5, ISP_TIMING.replyMs)
    return [r[1], r[2], r[3]]
      .map((x) => (x ?? 0).toString(16).padStart(2, '0'))
      .join('')
  }
  async setDevice() {
    await this.send([...SET_DEVICE_CMD])
    await this.ok('set_device')
  }
  async chipErase() {
    // SPI universal 0xAC 0x80; assert the reply and wait out the erase cycle —
    // a silent erase failure would AND bits into the new image.
    await this.send([0x56, 0xac, 0x80, 0x00, 0x00, EOP])
    const r = await this.take(3, ISP_TIMING.eraseMs)
    if (r.length < 3 || r[0] !== INSYNC || r[2] !== OK)
      throw new Error(
        `chip_erase failed: [${r.map((x) => x.toString(16)).join(' ')}]`,
      )
    await this.sleep(50 * ISP_TIMING.settle)
  }
  async universal(cmd: readonly number[]): Promise<number> {
    await this.send(universalCmd(cmd[0], cmd[1], cmd[2], cmd[3]))
    const r = await this.take(3, ISP_TIMING.replyMs)
    if (r.length < 3 || r[0] !== INSYNC || r[2] !== OK)
      throw new Error(
        `universal failed: [${r.map((x) => x.toString(16)).join(' ')}]`,
      )
    return r[1]
  }
  // every fuse write is read back and compared under the fuse's mask (bootProtocol ISP_FUSES)
  async writeFuseChecked(fuse: FuseName, v: number, label: string = fuse) {
    await this.universal(writeFuseCmd(fuse)(v))
    await this.sleep(10 * ISP_TIMING.settle)
    const got = await this.universal(readFuseCmd(fuse))
    if (!fuseMatches(fuse, got, v))
      throw new Error(
        `${label} verify failed: got 0x${got.toString(16)}, want 0x${(v & 0xff).toString(16)}`,
      )
  }
  private async loadAddress(wordAddr: number) {
    await this.send(loadAddressCmd(wordAddr))
    await this.ok('load_address')
  }
  async progFlashPage(wordAddr: number, data: number[]) {
    await this.loadAddress(wordAddr)
    await this.send(progPageCmd(MEM_FLASH, data))
    await this.ok('prog_page')
  }
  async readFlashPage(wordAddr: number, length: number): Promise<number[]> {
    return this.readPage(MEM_FLASH, wordAddr, length)
  }
  async readEeprom(byteAddr: number, length: number): Promise<number[]> {
    return this.readPage(MEM_EEPROM, byteAddr >> 1, length)
  }
  private async readPage(
    mem: number,
    wordAddr: number,
    length: number,
  ): Promise<number[]> {
    await this.loadAddress(wordAddr)
    await this.send([0x74, (length >> 8) & 0xff, length & 0xff, mem, EOP])
    const r = await this.take(length + 2, ISP_TIMING.replyMs)
    if (r.length < length + 2 || r[0] !== INSYNC || r[length + 1] !== OK)
      throw new Error('read_page failed')
    return r.slice(1, 1 + length)
  }
  async writeEeprom(byteAddr: number, data: number[]) {
    await this.loadAddress(byteAddr >> 1) // ArduinoISP does start = here*2
    await this.send(progPageCmd(MEM_EEPROM, data))
    await this.ok('write_eeprom')
  }
  async close() {
    // cancel the reader first: an in-flight write otherwise keeps the writer
    // lock and wedges the port for the next open
    try {
      await this.reader.cancel()
    } catch {
      // stream already errored (device gone); throwing here would mask the flash result
    }
    try {
      this.writer.releaseLock()
    } catch {
      // lock already released with the stream; same reason
    }
    await this.pump
  }
}

async function enterIsp(stk: Stk500, onProgress: Progress) {
  onProgress('reset', 0, 1)
  await stk.reset()
  await stk.sync()
  await stk.enterProgmode()
  const sig = await stk.readSignature()
  if (sig !== TARGET_SIGNATURE)
    throw new Error(`target signature 0x${sig} != 0x${TARGET_SIGNATURE}`)
  await stk.setDevice()
}

const u16 = (b: number[]) => b[0] | (b[1] << 8) // avr-gcc stores little-endian
const le16 = (v: number) => [v & 0xff, v >> 8]

// fw 2.2 migrates the v2.1 calibration only under the legacy magic, which the clobber destroys
function mustRescueLegacyCalibration(
  globalMagic: number,
  calMagic: number,
): boolean {
  return globalMagic === LEGACY_CAL_EEPROM_MAGIC && calMagic !== CAL_MAGIC
}

// Clobber the EEPROM magic so the firmware reseeds its factory bank on boot.
async function clobberMagic(stk: Stk500) {
  const magic = u16(await stk.readEeprom(MAGIC_ADDRESS, 2))
  const calMagic = u16(await stk.readEeprom(CAL_MAGIC_ADDRESS, 2))
  if (mustRescueLegacyCalibration(magic, calMagic)) {
    await stk.writeEeprom(
      CALIBRATION_ADDRESS,
      await stk.readEeprom(LEGACY_CALIBRATION_ADDRESS, CALIBRATION_BYTES),
    )
    await stk.writeEeprom(CAL_MAGIC_ADDRESS, le16(CAL_MAGIC))
  }
  await stk.writeEeprom(MAGIC_ADDRESS, [0xff, 0xff])
}

// keep: patches, settings and calibration stay. reset: the firmware reseeds patches, settings
// and bindings at its next boot. Both keep the calibration (cv2612_fw tools/isp_flash.py: same names).
export type EepromMode = 'keep' | 'reset'

// EESAVE is programmed across the chip erase (datasheet "Chip Erase"), then restored.
// With a bootloader the boot section goes first and page 0 last: once the bootloader verifies,
// its fuses and the clock are set, so a cut afterwards leaves a module that powers up blue.
export async function flashFirmware(
  port: FlashablePort,
  mem: Uint8Array,
  onProgress: Progress,
  eeprom: EepromMode,
): Promise<FlashResult> {
  if (mem.length !== FLASH_SIZE)
    throw new IspError(
      `image is ${mem.length} B, expected ${FLASH_SIZE}`,
      'untouched',
    )
  let len = mem.length
  while (len > 0 && mem[len - 1] === 0xff) len--
  // guard BEFORE the chip erase: a 404 HTML page, an empty file or a
  // dev-server fallback parses to zero data; erasing then writing nothing and
  // verifying zero pages would read as a false "flashed + verified".
  if (len < MIN_IMAGE_BYTES)
    throw new IspError(
      `firmware image too small (${len} B) — refusing to erase`,
      'untouched',
    )
  const bootloader = hasBootloader(mem)
  const pages = pagesToWrite(mem, len)
  const bootPages = pages.filter((a) => a >= BOOT_START)
  const appPages = pages.filter((a) => a > 0 && a < BOOT_START)
  const page0 = pages.filter((a) => a === 0)
  const stk = new Stk500(port)
  let chip: ChipState = 'untouched'
  let hfuseBefore = -1
  let hfuseAfter = -1
  let hfuseNow = -1
  const write = async (list: number[], phase: string) => {
    for (let i = 0; i < list.length; i++) {
      const addr = list[i]
      await stk.progFlashPage(
        addr >> 1,
        Array.from(mem.slice(addr, addr + PAGE)),
      )
      onProgress(phase, i + 1, list.length)
    }
  }
  const verify = async (list: number[], phase: string) => {
    let bad = 0
    for (let i = 0; i < list.length; i++) {
      const addr = list[i]
      const got = await stk.readFlashPage(addr >> 1, PAGE)
      if (got.some((b, k) => b !== mem[addr + k])) bad++
      onProgress(phase, i + 1, list.length)
    }
    return bad
  }
  const setHfuse = async (v: number, label: string) => {
    if (v === hfuseNow) return
    await stk.writeFuseChecked('hfuse', v, label)
    hfuseNow = v
  }
  try {
    await enterIsp(stk, onProgress)
    // read and plan the fuses BEFORE erasing: a refusal must leave the chip intact
    hfuseBefore = await stk.universal(READ_HFUSE)
    hfuseNow = hfuseBefore
    hfuseAfter = planHfuse(hfuseBefore, bootloader)
    const lfuseBefore = await stk.universal(READ_LFUSE)
    const efuseBefore = await stk.universal(READ_EFUSE)
    const calibrated =
      u16(await stk.readEeprom(CAL_MAGIC_ADDRESS, 2)) === CAL_MAGIC
    await setHfuse(hfuseBefore & ~BOARD_HFUSE_EESAVE, 'hfuse (EESAVE)')
    chip = 'needs-icsp'
    await stk.chipErase()
    const t0 = performance.now()
    let lfuseAfter = lfuseBefore
    let efuseAfter = efuseBefore
    // clock and brown-out level: written only over a verified image, skipped when already right
    const setClock = async () => {
      if (fuseMatches('lfuse', lfuseBefore, LFUSE_16MHZ_XTAL)) return
      onProgress('lfuse', 1, 1)
      await stk.writeFuseChecked('lfuse', LFUSE_16MHZ_XTAL)
      lfuseAfter = LFUSE_16MHZ_XTAL
    }
    const setBrownOut = async () => {
      if (fuseMatches('efuse', efuseBefore, BOARD_EFUSE)) return
      onProgress('efuse', 1, 1)
      await stk.writeFuseChecked('efuse', BOARD_EFUSE)
      efuseAfter = BOARD_EFUSE
    }
    if (bootloader) {
      await write(bootPages, 'bootloader')
      if (await verify(bootPages, 'verify bootloader'))
        throw new Error('the bootloader did not verify')
      await setHfuse(hfuseAfter & ~BOARD_HFUSE_EESAVE, 'hfuse (boot)')
      await setClock()
      chip = 'bootloader'
      await setBrownOut()
      await write(appPages, 'flash')
      const bad = await verify(appPages, 'verify')
      // page 0 stays erased: the bootloader keeps the module in update mode
      if (bad) throw new Error(`verify failed on ${bad} pages`)
      await write(page0, 'flash')
      if (await verify(page0, 'verify'))
        throw new Error('verify failed on page 0')
      chip = 'app'
    } else {
      await write(pages, 'flash')
      const bad = await verify(pages, 'verify')
      if (bad) throw new Error(`verify failed on ${bad} pages`)
      chip = 'app'
      await setClock()
      await setBrownOut()
    }
    if (eeprom === 'reset') await clobberMagic(stk)
    await setHfuse(hfuseAfter, 'hfuse')
    let lock: number | null = null
    if (bootloader) {
      await stk.writeFuseChecked('lock', BOOT_LOCK_BITS)
      lock = BOOT_LOCK_BITS
    }
    return {
      bytesWritten: len,
      pages: pages.length,
      seconds: (performance.now() - t0) / 1000,
      bootloader,
      hfuseBefore,
      hfuseAfter,
      lock,
      lfuseBefore,
      lfuseAfter,
      efuseBefore,
      efuseAfter,
      calibrated,
    }
  } catch (e) {
    // a failure mid-way must not leave EESAVE changed; if the link is gone, say so
    const target =
      chip === 'untouched' || chip === 'needs-icsp' ? hfuseBefore : hfuseAfter
    let leftover = ''
    if (hfuseBefore >= 0 && hfuseNow !== target)
      try {
        await stk.writeFuseChecked('hfuse', target, 'hfuse (restore)')
      } catch {
        leftover = ` (hfuse left at 0x${hfuseNow.toString(16)}: the next ICSP flash sets it back)`
      }
    throw new IspError(errorText(e) + leftover, chip)
  } finally {
    // leave programming mode on every path so a failed flash doesn't hold the
    // target in reset until a power cycle (best-effort: may be desynced)
    try {
      await stk.leaveProgmode()
    } catch {
      /* already failed / desynced */
    }
    await stk.close()
  }
}

// "Reset patches and settings to factory" without touching the firmware.
export async function resetEeprom(
  port: FlashablePort,
  onProgress: Progress,
): Promise<void> {
  const stk = new Stk500(port)
  try {
    await enterIsp(stk, onProgress)
    await clobberMagic(stk)
  } catch (e) {
    throw e instanceof IspError ? e : new IspError(errorText(e), 'untouched')
  } finally {
    try {
      await stk.leaveProgmode()
    } catch {
      /* best-effort */
    }
    await stk.close()
  }
}

export interface ModuleReport {
  signature: string
  lfuse: number
  hfuse: number
  efuse: number
  lock: number
  clockOk: boolean
  brownOutOk: boolean // efuse BODLEVEL as the ICSP flash sets it
  eepromKept: boolean // EESAVE programmed: a chip erase keeps the EEPROM
  bootloader: string | null // 'v3', 'v1 (no stamp)' or null
  bootFuses: boolean // reset enters the boot section
  app: string | null // 'v2.5', 'present (no stamp)' or null
  calibrated: boolean
  patchesValid: boolean // a global magic the current firmware loads without resetting
  magic: number // EEPROM_MAGIC as stored: the layout of the patches and settings
}

const STAMP_SCAN = 4 * PAGE // the stamp sits in .progmem, right after the vectors

const escapeRe = (t: string) => t.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
const findStamp = (bytes: number[], prefix: string): string | null => {
  const m = String.fromCharCode(...bytes).match(
    new RegExp(`${escapeRe(prefix)}(\\d+(?:\\.\\d+)?)\\0`),
  )
  return m ? m[1] : null
}

// Reads what is in the module without writing anything.
export async function readModule(
  port: FlashablePort,
  onProgress: Progress,
): Promise<ModuleReport> {
  const stk = new Stk500(port)
  try {
    await enterIsp(stk, onProgress)
    const lfuse = await stk.universal(READ_LFUSE)
    const hfuse = await stk.universal(READ_HFUSE)
    const efuse = await stk.universal(READ_EFUSE)
    const lock = await stk.universal(READ_LOCK)
    const boot: number[] = []
    for (let a = BOOT_START; a < FLASH_SIZE; a += BOOT_PAGE_SIZE)
      boot.push(...(await stk.readFlashPage(a >> 1, BOOT_PAGE_SIZE)))
    const head: number[] = []
    for (let a = 0; a < STAMP_SCAN; a += PAGE)
      head.push(...(await stk.readFlashPage(a >> 1, PAGE)))
    const bootVer = findStamp(boot, BOOT_STAMP_PREFIX)
    const appVer = findStamp(head, FW_STAMP_PREFIX)
    const magic = u16(await stk.readEeprom(MAGIC_ADDRESS, 2))
    const calMagic = u16(await stk.readEeprom(CAL_MAGIC_ADDRESS, 2))
    return {
      signature: TARGET_SIGNATURE,
      lfuse,
      hfuse,
      efuse,
      lock,
      clockOk: lfuse === LFUSE_16MHZ_XTAL,
      brownOutOk: fuseMatches('efuse', efuse, BOARD_EFUSE),
      eepromKept: !(hfuse & BOARD_HFUSE_EESAVE),
      bootloader: boot.every((b) => b === 0xff)
        ? null
        : bootVer
          ? `v${bootVer}`
          : 'v1 (no stamp)',
      bootFuses: (hfuse & BOOT_HFUSE_MASK) === BOOT_HFUSE_BITS,
      app:
        head[0] === 0xff && head[1] === 0xff
          ? null
          : appVer
            ? `v${appVer}`
            : 'present (no stamp)',
      calibrated: calMagic === CAL_MAGIC,
      // the layouts the firmware migrates in place (settings_bytes_of); magics between belong to other layouts
      patchesValid: [
        EEPROM_MAGIC,
        PREV_EEPROM_MAGIC,
        LEGACY_CAL_EEPROM_MAGIC,
      ].includes(magic),
      magic,
    }
  } catch (e) {
    throw e instanceof IspError ? e : new IspError(errorText(e), 'untouched')
  } finally {
    try {
      await stk.leaveProgmode()
    } catch {
      /* best-effort */
    }
    await stk.close()
  }
}
