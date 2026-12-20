/*
 * A programmer Uno on a fake Web Serial port, with an ATmega328PB on its ICSP lines.
 * Self-contained on purpose: the browser test injects makeFakeUno.toString() into the page.
 *
 * Uno: after a DTR reset, optiboot answers stk500v1 at 115200 for ~1 s (sketch upload),
 * then the sketch runs; only the programmer sketch answers ArduinoISP at 38400.
 * Target (datasheet DS40001906 "Chip Erase" and fuse tables): erase clears flash and lock
 * bits, and the EEPROM unless hfuse EESAVE is 0; fuses survive; flash programming only
 * clears bits; serial programming needs a running clock (SCK < fCPU/4).
 */
export function makeFakeUno(K, opts = {}) {
  const FLASH = 32768
  const INSYNC = 0x14
  const OK = 0x10
  const SPI_HZ = 1e6 / 6 // ArduinoISP SPI_CLOCK
  // (byte 1 << 8 | byte 2) of the serial-programming instructions: erase, fuse and lock read/write
  const KNOWN_UNIVERSAL = new Set([
    0xac80, 0x5000, 0x5808, 0x5800, 0x5008, 0xaca0, 0xaca8, 0xace0, 0xaca4,
  ])
  const OPTIBOOT_MS = opts.optibootMs ?? 1000
  const clockHz = (l) => {
    const cksel = l & 0x0f
    const f =
      cksel >= 0x08 ? 16e6 : cksel === 0x02 ? 8e6 : cksel === 0x03 ? 128e3 : 0
    return l & 0x80 ? f : f / 8
  }
  const chip = {
    lfuse: opts.lfuse ?? K.BOARD_LFUSE_BLANK,
    hfuse: opts.hfuse ?? K.BOARD_HFUSE_BLANK,
    lock: opts.lock ?? 0xff,
    efuse: (opts.efuse ?? K.BOARD_EFUSE_BLANK) & 0x0f, // bits 7..4 not implemented, read 1 (table 32-5)
    flash: new Uint8Array(opts.flash ?? new Uint8Array(FLASH).fill(0xff)),
    eeprom: new Uint8Array(opts.eeprom ?? new Uint8Array(1024).fill(0xff)),
    lfuseWrites: [], // [value, flash at that moment]
    efuseWrites: [], // [value, flash at that moment]
    erases: 0,
    unexpected: [], // commands a real ArduinoISP + 328PB would not take
    connected: opts.connected ?? true, // the ICSP cable on the module
  }
  const uno = {
    flash: new Uint8Array(opts.unoFlash ?? new Uint8Array(32768).fill(0xff)),
    sketch: opts.unoSketch ?? null, // the programmer sketch's image, to know when it runs
  }
  // efuseStuck: efuse writes are taken but do not land
  // fault: { kind: 'cut' | 'unplug' | 'flip' | 'garbage', at: n-th unit (page, EEPROM chunk, fuse write,
  // erase), on: 'page' to count flash pages only }; flipAt: byte address of a page whose first bit won't stick
  const fault = { ...(opts.fault ?? {}), units: 0, tripped: false }
  const log = []
  const alive = () =>
    chip.connected &&
    clockHz(chip.lfuse) / 4 >= SPI_HZ &&
    chip.hfuse & K.BOARD_HFUSE_RSTDISBL &&
    !(chip.hfuse & K.BOARD_HFUSE_SPIEN)
  const erase = () => {
    chip.erases++
    chip.flash.fill(0xff)
    chip.lock = 0xff
    if (chip.hfuse & K.BOARD_HFUSE_EESAVE) chip.eeprom.fill(0xff)
  }
  const programmerRuns = () => uno.sketch?.every((b, i) => uno.flash[i] === b)

  let baud = 0
  let mode = 'off' // 'optiboot' | 'sketch'
  let optibootUntil = 0
  let addr = 0
  let push = null
  let readerCtl = null
  const rx = (bytes) => {
    if (!push) return
    log.push(['rx', ...bytes])
    push(bytes)
  }
  const unit = (flashPage = false) => {
    if (!fault.kind || fault.tripped) return false
    if (fault.on === 'page' && !flashPage) return false
    if (++fault.units < fault.at) return false
    fault.tripped = true
    if (fault.kind === 'unplug') {
      port.readable = null
      port.writable = null
      readerCtl?.error(new Error('The device has been lost.'))
      throw new Error('The device has been lost.')
    }
    return fault.kind === 'cut'
  }
  const dead = () =>
    fault.tripped && (fault.kind === 'cut' || fault.kind === 'unplug')

  function optiboot(c) {
    const reply = (...b) => rx([INSYNC, ...b, OK])
    switch (c[0]) {
      case 0x30:
      case 0x50:
      case 0x42:
      case 0x45:
        return reply()
      case 0x51:
        mode = 'sketch'
        return reply()
      case 0x75:
        return reply(0x1e, 0x95, 0x0f)
      case 0x55:
        addr = c[1] | (c[2] << 8)
        return reply()
      case 0x64: {
        const n = (c[1] << 8) | c[2]
        uno.flash.set(c.slice(4, 4 + n), addr * 2)
        return reply()
      }
      case 0x74: {
        const n = (c[1] << 8) | c[2]
        return reply(...uno.flash.slice(addr * 2, addr * 2 + n))
      }
      default:
        return reply()
    }
  }

  function isp(c) {
    if (dead()) return
    const reply = (...b) => rx([INSYNC, ...b, OK])
    const spi = (v) => (alive() ? v : 0x00)
    switch (c[0]) {
      case 0x30:
      case 0x50:
      case 0x51:
      case 0x42:
      case 0x45:
        return reply()
      case 0x75:
        return reply(spi(0x1e), spi(0x95), spi(0x16))
      case 0x55:
        addr = c[1] | (c[2] << 8)
        return reply()
      case 0x56: {
        const [x, y, , d] = c.slice(1, 5)
        const isWrite = x === 0xac && y !== 0x80
        if (isWrite && unit()) return
        if (!alive()) return reply(0)
        if (x === 0xac && y === 0x80) {
          erase() // a link lost at the erase: the command already reached the chip
          if (unit()) return
          return reply(0)
        }
        if (x === 0x50 && y === 0x00) return reply(chip.lfuse)
        if (x === 0x50 && y === 0x08) return reply(chip.efuse | 0xf0)
        if (x === 0x58 && y === 0x08) return reply(chip.hfuse)
        if (x === 0x58 && y === 0x00) return reply(chip.lock | 0xc0)
        if (!KNOWN_UNIVERSAL.has((x << 8) | y))
          chip.unexpected.push([0x56, x, y])
        if (x === 0xac && y === 0xa0) {
          chip.lfuseWrites.push([d, chip.flash.slice()])
          chip.lfuse = d
        } else if (x === 0xac && y === 0xa8) chip.hfuse = d
        else if (x === 0xac && y === 0xa4) {
          chip.efuseWrites.push([d, chip.flash.slice()])
          if (!opts.efuseStuck) chip.efuse = d & 0x0f
        } else if (x === 0xac && y === 0xe0) chip.lock &= d
        return reply(0)
      }
      case 0x64: {
        const n = (c[1] << 8) | c[2]
        const data = c.slice(4, 4 + n)
        if (unit(c[3] === 0x46)) return
        if (!alive()) return reply()
        if (c[3] === 0x46) {
          const base = addr * 2
          data.forEach((v, k) => {
            chip.flash[base + k] &= v
          })
          if (fault.kind === 'flip' && fault.tripped && !fault.flipped) {
            fault.flipped = true
            chip.flash[base] ^= 0x01
          }
          if (base === opts.flipAt) chip.flash[base] ^= 0x01
        } else chip.eeprom.set(data, addr * 2)
        return reply()
      }
      case 0x74: {
        const n = (c[1] << 8) | c[2]
        const src = c[3] === 0x45 ? chip.eeprom : chip.flash
        return reply(...[...src.slice(addr * 2, addr * 2 + n)].map(spi))
      }
      default:
        chip.unexpected.push([c[0]])
        return reply()
    }
  }

  // stk500v1 frames end with 0x20; a page write carries its length
  let pending = []
  const frameLen = (b) => {
    if (b[0] === 0x64)
      return b.length >= 3 ? ((b[1] << 8) | b[2]) + 5 : Infinity
    return (
      { 48: 2, 80: 2, 81: 2, 117: 2, 85: 4, 86: 6, 116: 5, 66: 22, 69: 7 }[
        b[0]
      ] ?? 2
    )
  }
  const port = {
    readable: null,
    writable: null,
    getInfo: () => ({ usbVendorId: 0x2341, usbProductId: 0x0043 }),
    async open({ baudRate }) {
      if (port.readable) throw new Error('The port is already open.')
      baud = baudRate
      port.readable = new ReadableStream({
        start: (ctl) => {
          readerCtl = ctl
          push = (b) => ctl.enqueue(new Uint8Array(b))
        },
      })
      port.writable = new WritableStream({
        write(chunk) {
          const bytes = [...chunk]
          log.push(['tx', ...bytes])
          if (mode === 'optiboot' && Date.now() > optibootUntil) mode = 'sketch'
          pending.push(...bytes)
          while (pending.length && pending.length >= frameLen(pending)) {
            const f = pending.splice(0, frameLen(pending))
            if (mode === 'optiboot' && baud === 115200) {
              optibootUntil = Date.now() + OPTIBOOT_MS
              optiboot(f)
            } else if (mode === 'sketch' && baud === 38400 && programmerRuns())
              isp(f)
            else if (fault.kind === 'garbage') rx([0x00])
          }
        },
      })
      mode = 'sketch'
    },
    async close() {
      port.readable = null
      port.writable = null
      push = null
      pending = []
    },
    async setSignals({ dataTerminalReady }) {
      if (dataTerminalReady === false) return
      mode = 'optiboot' // the DTR edge resets the Uno into optiboot
      optibootUntil = Date.now() + OPTIBOOT_MS
      pending = []
    },
  }
  return { port, chip, uno, log, fault, clockHz }
}

// What the module does at power-up with this flash/fuses: 'app', 'blue' (bootloader waits for
// a MIDI update) or 'dead: …'. boot = the shipped bootloader image (full 32 KiB).
export function powerUp(chip, K, boot, clockHz) {
  const _FLASH = 32768
  if (clockHz(chip.lfuse) !== 16e6)
    return `dead: clock ${clockHz(chip.lfuse) / 1e6} MHz`
  const bootStart = [0x7000, 0x7800, 0x7c00, 0x7e00][(chip.hfuse >> 1) & 3]
  const vector = chip.hfuse & K.BOARD_HFUSE_BOOTRST ? 0 : bootStart
  const ours = chip.flash
    .subarray(K.BOOT_START)
    .every((b, i) => b === boot[K.BOOT_START + i])
  const erasedFrom = (a) => chip.flash.subarray(a).every((b) => b === 0xff)
  const appBlank = chip.flash.subarray(0, K.BOOT_START).every((b) => b === 0xff)
  let what
  if (vector === K.BOOT_START && ours)
    what = chip.flash[0] === 0xff && chip.flash[1] === 0xff ? 'blue' : 'app'
  else if (vector && erasedFrom(vector)) what = 'app'
  else if (vector) return 'dead: reset vector in other code'
  else what = 'app'
  if (what === 'app' && appBlank) return ours ? 'blue' : 'dead: flash empty'
  return what
}

// Node side: K from the generated constants, the shipped programmer sketch on the Uno, short
// timeouts; the port comes back open at the ISP baud. opts as makeFakeUno's.
export async function programmerRig(opts = {}) {
  const { readFileSync } = await import('node:fs')
  const K = {
    ...(await import('../src/utils/bootProtocol.gen.ts')),
    ...(await import('../src/utils/eepromLayout.gen.ts')),
  }
  const { ISP_TIMING, parseIntelHex } = await import(
    '../src/utils/ispFlasher.ts'
  )
  Object.assign(ISP_TIMING, {
    replyMs: 40,
    eraseMs: 40,
    unoBootMs: 12,
    pollMs: 0,
    settle: 0,
  })
  const pub = (f) =>
    readFileSync(new URL(`../public/firmware/${f}`, import.meta.url), 'utf8')
  const uno = parseIntelHex(pub(JSON.parse(pub('manifest.json')).uno)).mem
  const rig = makeFakeUno(K, {
    unoFlash: uno,
    unoSketch: uno,
    optibootMs: 6,
    ...opts,
  })
  await rig.port.open({ baudRate: 38400 })
  return { ...rig, K }
}
