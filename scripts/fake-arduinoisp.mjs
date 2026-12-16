// An ArduinoISP (STK500v1) with an ATmega328PB behind it, for flashFirmware to talk to:
// it keeps its own flash, EEPROM and fuses, decoded from the bytes on the wire.
const INSYNC = 0x14
const OK = 0x10
const EOP = 0x20
const SIGNATURE = [0x1e, 0x95, 0x16]

export function fakeArduinoIsp({ flashSize = 32768, eepromSize = 1024 } = {}) {
  const chip = {
    flash: new Uint8Array(flashSize).fill(0xff),
    eeprom: new Uint8Array(eepromSize).fill(0xff),
    fuses: { low: 0x62, high: 0xd9, lock: 0xff },
    pagesWritten: [],
    erased: 0,
  }
  let controller
  let here = 0 // word address, as ArduinoISP keeps it
  const reply = (...b) => controller.enqueue(Uint8Array.from(b))
  const universal = ([a, b, , d]) => {
    if (a === 0xac && b === 0x80) {
      chip.flash.fill(0xff)
      chip.erased++
      return 0
    }
    if (a === 0x58 && b === 0x08) return chip.fuses.high
    if (a === 0x50 && b === 0x00) return chip.fuses.low
    if (a === 0x58 && b === 0x00) return chip.fuses.lock
    if (a === 0xac && b === 0xa8) chip.fuses.high = d
    else if (a === 0xac && b === 0xa0) chip.fuses.low = d
    else if (a === 0xac && b === 0xe0) chip.fuses.lock = d
    else
      throw new Error(
        `fake ISP: universal ${[a, b].map((x) => x.toString(16))}`,
      )
    return 0
  }
  const command = (c) => {
    const want = (n) => {
      if (c.length !== n || c[n - 1] !== EOP)
        throw new Error(
          `fake ISP: command 0x${c[0].toString(16)} is ${c.length} B, want ${n} ending in EOP`,
        )
    }
    switch (c[0]) {
      case 0x30:
      case 0x50:
      case 0x51:
        want(2)
        return reply(INSYNC, OK)
      case 0x42:
        want(22)
        return reply(INSYNC, OK)
      case 0x75:
        want(2)
        return reply(INSYNC, ...SIGNATURE, OK)
      case 0x56:
        want(6)
        return reply(INSYNC, universal(c.slice(1, 5)), OK)
      case 0x55:
        want(4)
        here = c[1] | (c[2] << 8)
        return reply(INSYNC, OK)
      case 0x64: {
        const len = (c[1] << 8) | c[2]
        want(5 + len)
        const data = c.slice(4, 4 + len)
        if (c[3] === 0x46) {
          const at = here * 2
          if (at % 128 || len !== 128)
            throw new Error(
              `fake ISP: page write at 0x${at.toString(16)}, ${len} B`,
            )
          // flash bits only go 1 -> 0 without an erase
          data.forEach((v, k) => {
            chip.flash[at + k] &= v
          })
          chip.pagesWritten.push(at)
        } else if (c[3] === 0x45) chip.eeprom.set(data, here * 2)
        else throw new Error(`fake ISP: memory type 0x${c[3].toString(16)}`)
        return reply(INSYNC, OK)
      }
      case 0x74: {
        want(5)
        const len = (c[1] << 8) | c[2]
        const src = c[3] === 0x46 ? chip.flash : chip.eeprom
        return reply(INSYNC, ...src.slice(here * 2, here * 2 + len), OK)
      }
      default:
        throw new Error(`fake ISP: command 0x${c[0].toString(16)}`)
    }
  }
  const port = {
    readable: new ReadableStream({
      start(c) {
        controller = c
      },
    }),
    writable: new WritableStream({
      write(chunk) {
        command([...chunk])
      },
    }),
    setSignals: async () => {},
  }
  return { port, chip }
}

// flashFirmware waits out the Uno's reset and the fuse writes in real time; tests do not
export function withFastTimers(fn) {
  const real = globalThis.setTimeout
  globalThis.setTimeout = (cb, _ms, ...args) => real(cb, 0, ...args)
  return Promise.resolve()
    .then(fn)
    .finally(() => {
      globalThis.setTimeout = real
    })
}
