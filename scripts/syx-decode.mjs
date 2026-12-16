// The module's side of the MIDI update, written from bootloader/protocol.h: frames back to flash.
import assert from 'node:assert/strict'
import {
  BOOT_CMD_COMMIT,
  BOOT_CMD_PAGE,
  BOOT_PAGE_SIZE,
  BOOT_SYX_HDR1,
  BOOT_SYX_HDR2,
  BOOT_SYX_MFR_BYTES,
} from '../src/utils/bootProtocol.gen.ts'

// CRC-16/XMODEM, poly 0x1021, init 0 (bootloader/protocol.h)
const crc16 = (bytes) => {
  let c = 0
  for (const b of bytes) {
    c ^= b << 8
    for (let i = 0; i < 8; i++)
      c = c & 0x8000 ? ((c << 1) ^ 0x1021) & 0xffff : (c << 1) & 0xffff
  }
  return c
}
// every frame checked: framing, 7-bit packing, CRC, order, COMMIT last with page 0
export function syxToFlash(frames) {
  const flash = new Uint8Array(32768).fill(0xff)
  const mfr = BOOT_SYX_MFR_BYTES.length
  let committed = -1
  for (const [k, f] of frames.entries()) {
    assert.equal(committed, -1, 'a frame after COMMIT')
    assert.equal(f[0], 0xf0)
    assert.equal(f.at(-1), 0xf7)
    assert.deepEqual(f.slice(1, 1 + mfr), [...BOOT_SYX_MFR_BYTES])
    const packed = f.slice(1 + mfr, -1)
    assert.ok(
      packed.every((b) => b < 0x80),
      `frame ${k}: a data byte has bit 7`,
    )
    const body = []
    for (let i = 0; i < packed.length; i += 8) {
      const msbs = packed[i]
      packed.slice(i + 1, i + 8).forEach((b, j) => {
        body.push(b | (((msbs >> (6 - j)) & 1) << 7))
      })
    }
    const crc = (body.at(-2) << 8) | body.at(-1)
    const payload = body.slice(0, -2)
    assert.equal(crc16(payload), crc, `frame ${k}: CRC`)
    const [h1, h2, cmd, index, ...page] = payload
    assert.deepEqual([h1, h2], [BOOT_SYX_HDR1, BOOT_SYX_HDR2])
    assert.equal(page.length, BOOT_PAGE_SIZE)
    if (cmd === BOOT_CMD_PAGE) {
      assert.equal(index, k + 1, 'pages in order from 1')
      flash.set(page, index * BOOT_PAGE_SIZE)
    } else {
      assert.equal(cmd, BOOT_CMD_COMMIT)
      assert.equal(index, frames.length, 'COMMIT carries the page count')
      flash.set(page, 0)
      committed = k
    }
  }
  assert.equal(committed, frames.length - 1, 'the last frame commits page 0')
  return flash
}
