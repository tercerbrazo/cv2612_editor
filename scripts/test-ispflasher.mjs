/*
 * Tests for the Web Serial stk500 flasher (src/utils/ispFlasher.ts).
 * Run with: node scripts/test-ispflasher.mjs  (Node >= 22 strips the TS types.)
 *
 * These freeze the two things that silently corrupt a flash:
 *   - the Intel-HEX parser (wrong address/gap handling writes the wrong byte),
 *   - the exact stk500 command bytes (a wrong SET_DEVICE pagesize drops the
 *     Uno into byte-mode = 10x slower; a wrong mem-type writes flash as eeprom).
 * The hardware protocol is verified end-to-end on the bench; this is the
 * offline guard so a refactor can't drift the bytes unnoticed.
 */
import assert from 'node:assert/strict'
import {
  FLASH_SIZE,
  LFUSE_16MHZ_XTAL,
  loadAddressCmd,
  MEM_EEPROM,
  MEM_FLASH,
  MIN_IMAGE_BYTES,
  PAGE,
  parseIntelHex,
  progPageCmd,
  READ_LFUSE,
  SET_DEVICE_CMD,
  universalCmd,
  WRITE_LFUSE,
} from '../src/utils/ispFlasher.ts'

let passed = 0
const ok = (name) => {
  passed++
  console.log(`ok - ${name}`)
}

// build one Intel-HEX data record (type 00) with a correct checksum
const hexLine = (addr, bytes, type = 0x00) => {
  const b = [bytes.length, (addr >> 8) & 0xff, addr & 0xff, type, ...bytes]
  const sum = b.reduce((a, c) => a + c, 0)
  const cks = (0x100 - (sum & 0xff)) & 0xff
  return ':' + [...b, cks].map((x) => x.toString(16).padStart(2, '0')).join('')
}
const EOF_LINE = ':00000001FF'
const withChecksum = (b) =>
  ':' +
  [...b, (0x100 - (b.reduce((a, c) => a + c, 0) & 0xff)) & 0xff]
    .map((x) => x.toString(16).padStart(2, '0'))
    .join('')

// ---------------------------------------------------------------------------
// Intel HEX parser
// ---------------------------------------------------------------------------
{
  const text = [
    hexLine(0x0000, [0xde, 0xad, 0xbe, 0xef]),
    hexLine(0x0100, [0x12, 0x34]),
    EOF_LINE,
  ].join('\n')
  const { mem, len } = parseIntelHex(text)
  assert.equal(mem.length, FLASH_SIZE, 'image is full flash size')
  assert.deepEqual([...mem.slice(0, 4)], [0xde, 0xad, 0xbe, 0xef], 'data @0')
  assert.deepEqual([...mem.slice(0x100, 0x102)], [0x12, 0x34], 'data @0x100')
  assert.equal(mem[4], 0xff, 'gap byte is 0xFF')
  assert.equal(mem[0x0fff], 0xff, 'gap before 0x100 is 0xFF')
  assert.equal(len, 0x102, 'len is the highest written address + 1')
  ok('parseIntelHex: addresses, gap fill, len')
}

// round-trip: arbitrary bytes -> hex -> parse -> identical
{
  const src = new Uint8Array(300)
  for (let i = 0; i < src.length; i++) src[i] = (i * 7 + 3) & 0xff
  const lines = []
  for (let a = 0; a < src.length; a += 16)
    lines.push(hexLine(a, [...src.slice(a, a + 16)]))
  lines.push(EOF_LINE)
  const { mem, len } = parseIntelHex(lines.join('\r\n')) // CRLF too
  assert.equal(len, 300, 'round-trip len')
  assert.deepEqual([...mem.slice(0, 300)], [...src], 'round-trip bytes match')
  ok('parseIntelHex: round-trips arbitrary data (CRLF)')
}

// non-colon lines are skipped, not fatal
{
  const { len } = parseIntelHex(
    '; a comment\n\n' + hexLine(0, [1, 2, 3]) + '\n' + EOF_LINE,
  )
  assert.equal(len, 3, 'ignores blank/comment lines')
  ok('parseIntelHex: tolerates comment/blank lines')
}

// a damaged file is refused with its line, never flashed: each way a .hex arrives broken
{
  const good = [hexLine(0, [1, 2, 3, 4]), hexLine(4, [5, 6]), EOF_LINE]
  const swap = (i, line) => good.map((l, j) => (j === i ? line : l)).join('\n')
  const flip = (line, at) =>
    line.slice(0, at) + (line[at] === '0' ? '1' : '0') + line.slice(at + 1)
  const broken = {
    'an HTML 404 page': [
      '<!doctype html><title>404 Not Found</title>',
      /no end-of-file record/,
    ],
    'an empty download': ['', /no end-of-file record/],
    'cut before the end record (truncated download)': [
      good.slice(0, 2).join('\n'),
      /no end-of-file record/,
    ],
    'cut mid-byte': [
      good[0] + '\n' + good[1].slice(0, 10),
      /line 2: odd number of hex digits/,
    ],
    'cut between bytes': [
      good[0] + '\n' + good[1].slice(0, 13),
      /line 2: says 2 data bytes, carries 1/,
    ],
    'one data digit flipped': [swap(0, flip(good[0], 10)), /line 1: checksum/],
    'checksum digit flipped': [
      swap(1, flip(good[1], good[1].length - 1)),
      /line 2: checksum/,
    ],
    'a non-hex character': [
      swap(0, good[0].slice(0, 10) + 'zz' + good[0].slice(12)),
      /line 1: not hex/,
    ],
    // count byte says 5, two bytes follow, and the checksum is right for that: only the length check sees it
    'byte count larger than the line': [
      swap(1, withChecksum([5, 0, 4, 0, 5, 6])),
      /line 2: says 5 data bytes, carries 2/,
    ],
    'data after the end record (two files glued)': [
      [...good, hexLine(8, [9])].join('\n'),
      /after the end-of-file record/,
    ],
    'two end records': [
      [...good, EOF_LINE].join('\n'),
      /after the end-of-file record/,
    ],
    'an unknown record type': [
      swap(1, hexLine(4, [5, 6], 0x07)),
      /line 2: record type 07/,
    ],
    'data past the end of flash': [
      [':020000040001F9' /* base 0x10000 */, hexLine(0, [1]), EOF_LINE].join(
        '\n',
      ),
      /past the end of flash/,
    ],
  }
  for (const [what, [text, why]] of Object.entries(broken))
    assert.throws(() => parseIntelHex(text), why, `${what} must be refused`)
  assert.ok(
    0 < MIN_IMAGE_BYTES,
    'and below the parser, the erase guard still holds',
  )
  ok(
    `parseIntelHex: ${Object.keys(broken).length} kinds of damaged file refused with their line`,
  )
}

// what the spec allows still parses: text before ':', start-address records, LF or CRLF
{
  const { len } = parseIntelHex(
    [
      'junk before the colon ' + hexLine(0, [7, 8]),
      ':0400000500000000F7',
      EOF_LINE,
    ].join('\r\n'),
  )
  assert.equal(len, 2)
  ok(
    'parseIntelHex: ignores text before the start code and start-address records',
  )
}

// every .hex the editor ships parses strictly: the catalog firmware and the bootloader
{
  const { readdirSync, readFileSync } = await import('node:fs')
  const dir = new URL('../public/firmware/', import.meta.url)
  const shipped = readdirSync(dir).filter((f) => f.endsWith('.hex'))
  assert.ok(
    shipped.length >= 2,
    `public/firmware has ${shipped.length} .hex files`,
  )
  for (const f of shipped) {
    const { len } = parseIntelHex(readFileSync(new URL(f, dir), 'utf8'))
    assert.ok(len > 0, `${f} has data`)
  }
  ok(`parseIntelHex: the ${shipped.length} shipped .hex files parse strictly`)
}

// ---------------------------------------------------------------------------
// stk500 command bytes (freeze them)
// ---------------------------------------------------------------------------
{
  // SET_DEVICE must carry pagesize=128 (bytes 12-13 big-endian) — the whole
  // reason flashing is fast. A zero here = byte-mode = ~10x slower.
  // array[0] is the 0x42 opcode, so ArduinoISP's buff[n] is array[n+1].
  // pagesize = beget16(&buff[12]) -> array indices 13,14.
  assert.equal(SET_DEVICE_CMD[0], 0x42, 'SET_DEVICE opcode')
  assert.equal(SET_DEVICE_CMD[13], 0x00, 'pagesize hi (buff[12])')
  assert.equal(SET_DEVICE_CMD[14], 0x80, 'pagesize lo = 128 (buff[13])')
  assert.equal(SET_DEVICE_CMD[15], 0x04, 'eepromsize hi = 1024 (buff[14])')
  assert.equal(SET_DEVICE_CMD[16], 0x00, 'eepromsize lo (buff[15])')
  assert.equal(SET_DEVICE_CMD.at(-1), 0x20, 'CRC_EOP terminator')
  assert.equal(PAGE, 128, 'flash page size matches SET_DEVICE pagesize')
  ok('SET_DEVICE: pagesize=128 (page-mode), eepromsize=1024, EOP')
}
{
  // LOAD_ADDRESS is little-endian word address
  assert.deepEqual(
    loadAddressCmd(0x1234),
    [0x55, 0x34, 0x12, 0x20],
    'load addr LE',
  )
  assert.deepEqual(loadAddressCmd(0), [0x55, 0x00, 0x00, 0x20], 'load addr 0')
  ok('loadAddressCmd: little-endian word address')
}
{
  // PROG_PAGE: [0x64, len_hi, len_lo, memtype, ...data, EOP]
  const data = [0xaa, 0xbb]
  assert.deepEqual(
    progPageCmd(MEM_FLASH, data),
    [0x64, 0x00, 0x02, 0x46, 0xaa, 0xbb, 0x20],
    'prog flash page',
  )
  assert.equal(
    progPageCmd(MEM_EEPROM, data)[3],
    0x45,
    'eeprom mem-type is E (0x45)',
  )
  const full = progPageCmd(MEM_FLASH, new Array(PAGE).fill(0))
  assert.equal(full[1], 0x00, 'len hi for 128')
  assert.equal(full[2], 0x80, 'len lo for 128')
  assert.equal(full.length, PAGE + 5, 'frame is header(4)+data+EOP')
  ok('progPageCmd: length header, mem-type, EOP')
}

// ---------------------------------------------------------------------------
// fuse command bytes (freeze them) — 328PB Serial Programming Instruction Set
// ---------------------------------------------------------------------------
{
  assert.deepEqual(
    universalCmd(0xac, 0xa0, 0x00, 0xff),
    [0x56, 0xac, 0xa0, 0x00, 0xff, 0x20],
    'UNIVERSAL frame: 0x56 + 4 bytes + EOP',
  )
  assert.deepEqual([...READ_LFUSE], [0x50, 0x00, 0x00, 0x00], 'read fuse low')
  assert.deepEqual(
    WRITE_LFUSE(0xff),
    [0xac, 0xa0, 0x00, 0xff],
    'write fuse low',
  )
  assert.equal(LFUSE_16MHZ_XTAL, 0xff, '16MHz-crystal lfuse value')
  ok('fuse opcodes: READ_LFUSE 0x50, WRITE_LFUSE 0xAC 0xA0, lfuse=0xFF')
}

// end-to-end fuse scenarios (lfuse, hfuse, lock, EEPROM) live in test-isp-fuses.mjs

console.log(`\n# ${passed} tests passed`)
