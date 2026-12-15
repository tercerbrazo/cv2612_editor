// STK500v1 flasher over Web Serial: host -> Arduino Uno (ArduinoISP @38400)
// -> ATmega328PB over ICSP. Mirrors avrdude/ArduinoISP: a SET_DEVICE with
// pagesize=128 enables page-mode commits (byte-mode is ~10x slower).
//
// The caller owns the port (opened at 38400 by the monitor) and MUST stop the
// telemetry read loop first: flashing needs exclusive reader+writer plus
// setSignals() for the DTR reset that restarts the Uno into ArduinoISP.

import {
  BOARD_LFUSE,
  BOOT_HFUSE_BITS,
  BOOT_HFUSE_MASK,
  BOOT_LOCK_BITS,
  BOOT_START,
} from './bootProtocol.gen.ts'
import {
  CAL_MAGIC,
  CAL_MAGIC_ADDRESS,
  CALIBRATION_ADDRESS,
  CALIBRATION_BYTES,
  LEGACY_CAL_EEPROM_MAGIC,
  LEGACY_CALIBRATION_ADDRESS,
  MAGIC_ADDRESS,
} from './eepromLayout.gen.ts'

export interface FlashablePort {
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
export const TARGET_SIGNATURE = '1e9516'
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
export const READ_HFUSE = [0x58, 0x08, 0x00, 0x00] as const
export const WRITE_HFUSE = (v: number) => [0xac, 0xa8, 0x00, v] as const
export const READ_LOCK = [0x58, 0x00, 0x00, 0x00] as const
export const WRITE_LOCK = (v: number) => [0xac, 0xe0, 0x00, v] as const
export const READ_LFUSE = [0x50, 0x00, 0x00, 0x00] as const
export const WRITE_LFUSE = (v: number) => [0xac, 0xa0, 0x00, v] as const
// lfuse = clock: a virgin 328PB runs at 1 MHz RC; flash+verify still pass over SCK
export const LFUSE_16MHZ_XTAL = BOARD_LFUSE
const HFUSE_RSTDISBL = 0x80 // 0 = RESET pin disabled: no more ISP
const HFUSE_SPIEN = 0x20 // 1 = serial programming disabled
const HFUSE_BOOTRST = 0x01
export const HFUSE_EESAVE = 0x08 // 0 = EEPROM preserved through chip erase
const LOCK_MASK = 0x3f // bits 7..6 are unimplemented and may read either way

// hfuse for an image: with a bootloader, BOOTSZ/BOOTRST from bootProtocol;
// app-only, BOOTRST unprogrammed so reset starts at 0x0000 as before.
export function planHfuse(current: number, withBootloader: boolean): number {
  if (!(current & HFUSE_RSTDISBL) || current & HFUSE_SPIEN)
    throw new Error(
      `hfuse 0x${current.toString(16)} has ISP disabled bits: refusing to touch it`,
    )
  return withBootloader
    ? (current & ~BOOT_HFUSE_MASK) | BOOT_HFUSE_BITS
    : current | HFUSE_BOOTRST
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

export interface FlashResult {
  bytesWritten: number
  pages: number
  verifyBad: number
  seconds: number
  bootloader: boolean
  hfuseBefore: number
  hfuseAfter: number
  lock: number | null
  lfuseBefore: number
  lfuseAfter: number
}

export type Progress = (phase: string, done: number, total: number) => void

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
class Stk500 {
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
  private sleep = (ms: number) => new Promise((r) => setTimeout(r, ms))
  private async take(n: number, timeoutMs: number): Promise<number[]> {
    const dl = Date.now() + timeoutMs
    while (this.buf.length < n && Date.now() < dl) await this.sleep(3)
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
    const r = await this.take(2, 2000)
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
    await this.sleep(120)
    await this.port.setSignals({ dataTerminalReady: true, requestToSend: true })
    await this.sleep(50)
    await this.sleep(2500)
    this.buf.length = 0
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
    const r = await this.take(5, 2000)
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
    const r = await this.take(3, 3000)
    if (r.length < 3 || r[0] !== INSYNC || r[2] !== OK)
      throw new Error(
        `chip_erase failed: [${r.map((x) => x.toString(16)).join(' ')}]`,
      )
    await this.sleep(50)
  }
  async universal(cmd: readonly number[]): Promise<number> {
    await this.send(universalCmd(cmd[0], cmd[1], cmd[2], cmd[3]))
    const r = await this.take(3, 2000)
    if (r.length < 3 || r[0] !== INSYNC || r[2] !== OK)
      throw new Error(
        `universal failed: [${r.map((x) => x.toString(16)).join(' ')}]`,
      )
    return r[1]
  }
  async writeFuseChecked(
    label: string,
    write: readonly number[],
    read: readonly number[],
    mask = 0xff,
  ) {
    await this.universal(write)
    await this.sleep(10)
    const got = await this.universal(read)
    if ((got & mask) !== (write[3] & mask))
      throw new Error(
        `${label} verify failed: got 0x${got.toString(16)}, want 0x${(write[3] & 0xff).toString(16)}`,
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
    const r = await this.take(length + 2, 2000)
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
export function mustRescueLegacyCalibration(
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

export type EepromMode = 'keep' | 'factory'

// Both modes program EESAVE across the chip erase (datasheet table 32-6), then restore it:
// the calibration (end of EEPROM) always survives; factory also clobbers the global magic.
export async function flashFirmware(
  port: FlashablePort,
  mem: Uint8Array,
  onProgress: Progress,
  eeprom: EepromMode,
): Promise<FlashResult> {
  if (mem.length !== FLASH_SIZE)
    throw new Error(`image is ${mem.length} B, expected ${FLASH_SIZE}`)
  let len = mem.length
  while (len > 0 && mem[len - 1] === 0xff) len--
  // guard BEFORE the chip erase: a 404 HTML page, an empty file or a
  // dev-server fallback parses to zero data; erasing then writing nothing and
  // verifying zero pages would read as a false "flashed + verified".
  if (len < MIN_IMAGE_BYTES)
    throw new Error(`firmware image too small (${len} B) — refusing to erase`)
  const pages = pagesToWrite(mem, len)
  const bootloader = hasBootloader(mem)
  const stk = new Stk500(port)
  let hfuseBefore = -1
  let hfuseNow = -1
  let finished = false
  let lfuseBefore = -1
  try {
    await enterIsp(stk, onProgress)
    // read and plan the fuse BEFORE erasing: a refusal must leave the chip intact
    hfuseBefore = await stk.universal(READ_HFUSE)
    hfuseNow = hfuseBefore
    const hfuseAfter = planHfuse(hfuseBefore, bootloader)
    if (hfuseNow & HFUSE_EESAVE) {
      hfuseNow &= ~HFUSE_EESAVE
      await stk.writeFuseChecked(
        'hfuse (EESAVE)',
        WRITE_HFUSE(hfuseNow),
        READ_HFUSE,
      )
    }
    // the clock fuse is read before erasing too, written only over a verified image
    lfuseBefore = await stk.universal(READ_LFUSE)
    await stk.chipErase()
    const t0 = performance.now()
    for (let i = 0; i < pages.length; i++) {
      const addr = pages[i]
      await stk.progFlashPage(
        addr >> 1,
        Array.from(mem.slice(addr, addr + PAGE)),
      )
      onProgress('flash', i + 1, pages.length)
    }
    if (eeprom === 'factory') await clobberMagic(stk)
    let verifyBad = 0
    for (let i = 0; i < pages.length; i++) {
      const addr = pages[i]
      const got = await stk.readFlashPage(addr >> 1, PAGE)
      for (let k = 0; k < PAGE; k++)
        if (got[k] !== mem[addr + k]) {
          verifyBad++
          break
        }
      onProgress('verify', i + 1, pages.length)
    }
    let lock: number | null = null
    // boot bits only after a verified image: a bad flash keeps the old reset vector
    const hfuseFinal = verifyBad === 0 ? hfuseAfter : hfuseBefore
    if (hfuseFinal !== hfuseNow) {
      await stk.writeFuseChecked('hfuse', WRITE_HFUSE(hfuseFinal), READ_HFUSE)
      hfuseNow = hfuseFinal
    }
    let lfuseAfter = lfuseBefore
    if (verifyBad === 0) {
      if (lfuseBefore !== LFUSE_16MHZ_XTAL) {
        onProgress('lfuse', 1, 1)
        await stk.writeFuseChecked(
          'lfuse',
          WRITE_LFUSE(LFUSE_16MHZ_XTAL),
          READ_LFUSE,
        )
        lfuseAfter = LFUSE_16MHZ_XTAL
      }
      if (bootloader) {
        await stk.writeFuseChecked(
          'lock',
          WRITE_LOCK(BOOT_LOCK_BITS),
          READ_LOCK,
          LOCK_MASK,
        )
        lock = BOOT_LOCK_BITS
      }
    }
    finished = true
    return {
      bytesWritten: len,
      pages: pages.length,
      verifyBad,
      seconds: (performance.now() - t0) / 1000,
      bootloader,
      hfuseBefore,
      hfuseAfter: hfuseFinal,
      lock,
      lfuseBefore,
      lfuseAfter,
    }
  } finally {
    // a failure mid-way must not leave EESAVE changed (best-effort: may be desynced)
    if (!finished && hfuseBefore >= 0 && hfuseNow !== hfuseBefore)
      try {
        await stk.writeFuseChecked(
          'hfuse (restore)',
          WRITE_HFUSE(hfuseBefore),
          READ_HFUSE,
        )
      } catch {
        /* reported by the original error */
      }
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

// Just reseed: clobber the magic, no flash write.
export async function eraseEeprom(
  port: FlashablePort,
  onProgress: Progress,
): Promise<void> {
  const stk = new Stk500(port)
  try {
    await enterIsp(stk, onProgress)
    await clobberMagic(stk)
  } finally {
    try {
      await stk.leaveProgmode()
    } catch {
      /* best-effort */
    }
    await stk.close()
  }
}
