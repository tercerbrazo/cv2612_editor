// Bank files and the backup's bank: a saved bank loads back exactly, flashes the same image as the
// bank it was saved from on both routes, broken files are refused with their reason.
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import {
  BANK_LR,
  bankSummary,
  readBank,
  userBankEntries,
  withUserBank,
} from '../src/flasher/bank.ts'
import {
  bootloaderFromHex,
  withBootloader,
} from '../src/flasher/firmwareCatalog.ts'
import {
  BANK_FILE_MAX_BYTES,
  encodeBankFile,
  placeBank,
  readBankFile,
} from '../src/utils/bankFile.ts'
import { BOOT_START } from '../src/utils/bootProtocol.gen.ts'
import { encodeChannel } from '../src/utils/channelBytes.ts'
import { BANK_CAPACITY } from '../src/utils/defaultBank.gen.ts'
import { flashFirmware } from '../src/utils/ispFlasher.ts'
import { memToFrames } from '../src/utils/midiFlasher.ts'
import { cutName } from '../src/utils/names.ts'
import {
  BANK_SINCE_VERSION,
  CURRENT_VERSION,
  INIT_INSTRUMENT_ID,
  MIGRATIONS,
  OLDEST_READABLE,
  restoreState,
  withBankOf,
} from '../src/utils/persist.ts'
import { placeInLibrary } from '../src/utils/shareLink.ts'
import {
  BANK_CASES,
  baseImage,
  bootImageText,
  defaultIds,
  library,
  userIds,
  userLibrary,
} from './bank-cases.mjs'
import { programmerRig } from './fake-isp-chip.mjs'
import { syxToFlash } from './syx-decode.mjs'

let groups = 0
const ok = (what) => {
  groups++
  console.log(`ok - ${what}`)
}
const hex = (b) => Buffer.from(b).toString('hex')
const base = baseImage()
const shippedAt = (slot) => defaultIds[slot] ?? INIT_INSTRUMENT_ID

// what Save bank writes, as text on disk
const save = (name, bank, lib) =>
  JSON.stringify(
    encodeBankFile(
      name,
      userBankEntries(bank, defaultIds, lib, INIT_INSTRUMENT_ID),
    ),
  )

// what Load bank does in another editor: its own library, each sound reused or added
function load(text, lib) {
  const read = readBankFile(text)
  assert.ok(read.ok, read.reason)
  const into = structuredClone(lib)
  let n = 0
  const placed = placeBank(read.file, shippedAt, (name, instrument) => {
    const p = placeInLibrary(Object.values(into), name, instrument)
    if ('reuse' in p) return p.reuse
    const id = `loaded-${n++}`
    into[id] = { id, name: p.name, system: false, instrument }
    return id
  })
  return { file: read.file, bank: placed, library: into }
}

// save -> load: every position's name and sound; saving the loaded bank writes the same file
for (const [name, bank] of BANK_CASES) {
  const entries = userBankEntries(
    bank,
    defaultIds,
    userLibrary,
    INIT_INSTRUMENT_ID,
  )
  const text = save(`Case ${name}`, bank, userLibrary)
  const got = load(text, library)
  assert.equal(got.file.name, `Case ${name}`)
  assert.equal(got.file.positions.length, bank.size, `${name}: count`)
  assert.deepEqual(
    got.file.positions,
    entries.map((e) => ({ name: cutName(e.name), instrument: e.instrument })),
    `${name}: positions`,
  )
  assert.equal(
    save(`Case ${name}`, got.bank, got.library),
    text,
    `${name}: the loaded bank saves to the same file`,
  )
}
ok(
  `${BANK_CASES.length} banks: save -> load gives back every position's name and sound, and saves to the same file`,
)

// save -> load -> image == the image of the bank it was saved from; the image holds the file's bytes
const boot = bootloaderFromHex(bootImageText())
const loadedImages = []
for (const [name, bank] of BANK_CASES) {
  const fromMemory = withUserBank(
    base,
    bank,
    defaultIds,
    userLibrary,
    INIT_INSTRUMENT_ID,
  )
  const got = load(save(name, bank, userLibrary), library)
  const fromFile = withUserBank(
    base,
    got.bank,
    defaultIds,
    got.library,
    INIT_INSTRUMENT_ID,
  )
  assert.equal(
    hex(fromFile.mem),
    hex(fromMemory.mem),
    `${name}: the image from the loaded file differs from the in-memory bank's`,
  )
  const want = got.file.positions.map((p) =>
    hex(encodeChannel(p.instrument, BANK_LR)),
  )
  assert.deepEqual(readBank(fromFile.mem).map(hex), want, `${name}: image`)
  loadedImages.push([name, fromFile, want])
}
ok(
  `${BANK_CASES.length} banks: the image built from the loaded file is byte for byte the in-memory bank's, and holds the file's positions`,
)

// both routes: what the module ends up with holds the loaded bank
for (const [name, img, want] of loadedImages) {
  const viaMidi = syxToFlash(memToFrames(img.mem))
  assert.equal(
    hex(viaMidi.slice(0, BOOT_START)),
    hex(img.mem.slice(0, BOOT_START)),
  )
  assert.deepEqual(readBank(viaMidi).map(hex), want, `${name}: bank over MIDI`)
}
for (const [name, img, want] of loadedImages.filter(([n]) =>
  ['full', 'seven, one gone'].includes(n),
)) {
  const { port, chip } = await programmerRig()
  await flashFirmware(port, withBootloader(img, boot).mem, () => {}, 'keep')
  assert.deepEqual(
    readBank(chip.flash).map(hex),
    want,
    `${name}: bank over ICSP`,
  )
}
ok(
  `a loaded bank file reaches the module: ${loadedImages.length} banks decoded from the MIDI update, 2 from the simulated ICSP chip`,
)

// SSG-EG: a bank that uses it is a version 2 file; one without stays version 1, read with it off
{
  const full = BANK_CASES.find(([n]) => n === 'full')[1]
  const good = JSON.parse(save('Good', full, userLibrary))
  const uses = good.positions.some((p) => p.operators.some((o) => o.ssg))
  assert.ok(uses, 'the full bank case carries SSG-EG somewhere')
  assert.equal(good.version, 2, 'a bank using SSG-EG saves as version 2')
  const plain = structuredClone(good)
  for (const p of plain.positions) for (const o of p.operators) o.ssg = 0
  const resaved = encodeBankFile(
    'Plain',
    plain.positions.map(({ name, ...instrument }) => ({ name, instrument })),
  )
  assert.equal(resaved.version, 1, 'a bank without SSG-EG saves as version 1')
  const v1 = structuredClone(plain)
  v1.version = 1
  for (const p of v1.positions) for (const o of p.operators) delete o.ssg
  const read = readBankFile(JSON.stringify(v1))
  assert.ok(read.ok, read.reason)
  assert.ok(
    read.file.positions.every((p) =>
      p.instrument.operators.every((o) => o.ssg === 0),
    ),
    'a version 1 file loads with SSG-EG off',
  )
  const v2 = readBankFile(JSON.stringify(good))
  assert.ok(v2.ok, v2.reason)
  assert.deepEqual(
    v2.file.positions.map((p) => p.instrument.operators.map((o) => o.ssg)),
    good.positions.map((p) => p.operators.map((o) => o.ssg)),
    'a version 2 file keeps every SSG-EG',
  )
  ok('bank files: SSG-EG makes a version 2 file; version 1 loads with it off')
}

// refusals: each with its reason, from one valid file
{
  const full = BANK_CASES.find(([n]) => n === 'full')[1]
  const good = JSON.parse(save('Good', full, userLibrary))
  assert.ok(readBankFile(JSON.stringify(good)).ok, 'the base file loads')
  const edit = (fn) => {
    const f = structuredClone(good)
    fn(f)
    return JSON.stringify(f)
  }
  const text = JSON.stringify(good)
  const seven = JSON.parse(
    save(
      'Seven',
      BANK_CASES.find(([n]) => n.startsWith('seven'))[1],
      userLibrary,
    ),
  )
  const small = (fn) => {
    const f = structuredClone(seven)
    fn(f)
    return JSON.stringify(f)
  }
  const padded = text.replace(/}$/, `${' '.repeat(BANK_FILE_MAX_BYTES)}}`)
  const cases = [
    [
      'truncated JSON',
      text.slice(0, text.length / 2),
      'Not a valid JSON file.',
    ],
    ['empty file', '', 'Not a valid JSON file.'],
    [
      'a patch file',
      '{"kind":"cv2612-patch","version":18}',
      'Not a CV2612 bank file.',
    ],
    ['a list', '[1,2]', 'Not a CV2612 bank file.'],
    [
      'unknown version',
      edit((f) => {
        f.version = 3
      }),
      'Bank file version 3; this editor reads 1 and 2.',
    ],
    [
      'no version',
      edit((f) => {
        delete f.version
      }),
      'Bank file version undefined; this editor reads 1 and 2.',
    ],
    [
      'unknown field',
      edit((f) => {
        f.library = {}
      }),
      'Unknown field library.',
    ],
    [
      'blank name',
      edit((f) => {
        f.name = '  '
      }),
      'Bank name: name must be 1-60 characters.',
    ],
    [
      'count one more than the positions',
      small((f) => {
        f.count++
      }),
      'count says 8 positions, the file has 7.',
    ],
    [
      'count one less',
      small((f) => {
        f.count--
      }),
      'count says 6 positions, the file has 7.',
    ],
    [
      'count a string',
      edit((f) => {
        f.count = '42'
      }),
      `count must be 0-${BANK_CAPACITY} (the module's bank), got "42".`,
    ],
    [
      'more positions than the module holds',
      edit((f) => {
        f.positions.push(f.positions[0])
        f.count++
      }),
      `count must be 0-${BANK_CAPACITY} (the module's bank), got ${BANK_CAPACITY + 1}.`,
    ],
    [
      'operator field out of range',
      edit((f) => {
        f.positions[2].operators[1].ar = 40
      }),
      'Position 3: operator 2: ar must be an integer 0-31, got 40.',
    ],
    [
      'channel field missing',
      edit((f) => {
        delete f.positions[9].al
      }),
      'Position 10: al must be an integer 0-7, got undefined.',
    ],
    [
      'unknown instrument field',
      edit((f) => {
        f.positions[0].origin = 'x'
      }),
      'Position 1: unknown field origin.',
    ],
    [
      'three operators',
      edit((f) => {
        f.positions[41].operators.pop()
      }),
      'Position 42: an instrument has exactly 4 operators.',
    ],
    [
      'oversized',
      padded,
      `${Math.ceil(padded.length / 1024)} KB is too big for a bank file (at most ${BANK_FILE_MAX_BYTES / 1024} KB).`,
    ],
  ]
  for (const [what, text, reason] of cases)
    assert.deepEqual(readBankFile(text), { ok: false, reason }, what)
  ok(`${cases.length} broken bank files refused, each with its reason`)
}

// Flash firmware's Bank line names the loaded file
{
  const bank = { ...BANK_CASES[6][1], file: 'Live set 2026-12-16.json' }
  assert.equal(
    bankSummary(bank, defaultIds),
    'your bank · Live set 2026-12-16.json · 42 positions · 2 changed from factory',
  )
  assert.equal(
    bankSummary(
      { size: defaultIds.length, overrides: {}, file: 'f.json' },
      defaultIds,
    ),
    'factory bank · f.json',
  )
  ok('the bank line: file, positions and how many differ from factory')
}

// the backup carries the bank; one from before the bank keeps the bank in use
{
  assert.equal(CURRENT_VERSION, 19)
  assert.equal(BANK_SINCE_VERSION, 17)
  const v15 = JSON.parse(
    readFileSync(new URL('./fixtures/state-v15.json', import.meta.url), 'utf8'),
  )
  const settings = restoreState(v15, library, { settings: {} }).state.settings
  const old = restoreState(v15, library, { settings })
  assert.ok(old.ok)
  assert.equal(old.hasBank, false, 'a version 15 backup has no bank')

  const mine = Object.fromEntries(userIds.map((id) => [id, userLibrary[id]]))
  const current = {
    bank: {
      size: 9,
      overrides: { 0: userIds[0], 4: userIds[3], 30: userIds[1] },
      name: 'Live set',
      file: 'Live set 2026-12-16.json',
    },
    library: { ...library, ...mine },
  }
  // a current backup: the bank comes back as saved
  const withBank = {
    ...old.state,
    bank: current.bank,
    library: { ...old.state.library, ...mine },
  }
  const back = restoreState(JSON.parse(JSON.stringify(withBank)), library, {
    settings,
  })
  assert.ok(back.ok, back.reason)
  assert.equal(back.hasBank, true)
  assert.deepEqual(back.state.bank, current.bank, 'the backup holds the bank')
  assert.equal(back.dangling, old.dangling)

  // an old backup: the current bank stays, with the user instruments it plays
  const kept = restoreState(
    JSON.parse(JSON.stringify(withBankOf(old.state, current))),
    library,
    { settings },
  )
  assert.ok(kept.ok, kept.reason)
  assert.deepEqual(kept.state.bank, current.bank, 'the current bank is kept')
  assert.equal(kept.dangling, old.dangling, 'no bank slot lost its instrument')
  assert.deepEqual(kept.state.patches, old.state.patches, 'the backup patches')
  const img = (s) =>
    hex(
      withUserBank(base, s.bank, defaultIds, s.library, INIT_INSTRUMENT_ID).mem,
    )
  assert.equal(img(kept.state), img(current), 'it flashes the same bank')

  // version 17: a bank without a name or file loads as an unnamed one
  let v17 = structuredClone(v15)
  for (let at = 15; at < 17; at++) v17 = MIGRATIONS[at - OLDEST_READABLE](v17)
  assert.equal(v17.version, 17)
  v17.bank = { size: 5, overrides: { 1: userIds[2] } }
  v17.library = { ...v17.library, [userIds[2]]: userLibrary[userIds[2]] }
  const r17 = restoreState(v17, library, { settings })
  assert.ok(r17.ok, r17.reason)
  assert.equal(r17.hasBank, true)
  assert.deepEqual(r17.state.bank, {
    size: 5,
    overrides: { 1: userIds[2] },
    name: '',
    file: '',
  })
  ok(
    'backup: version 18 carries the bank with its name and file; 15 keeps the current bank and its instruments; 17 migrates',
  )
}

console.log(`bank-file: ${groups} groups passed`)
