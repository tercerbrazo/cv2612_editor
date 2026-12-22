// Each mutation breaks one bank file rule and test-bank-file.mjs must fail; one that does not
// match exactly once is an error. npm run test:mutate-bank-file
import { execFileSync } from 'node:child_process'
import { readFileSync, writeFileSync } from 'node:fs'

const F = 'src/utils/bankFile.ts'
const P = 'src/utils/persist.ts'
const B = 'src/flasher/bank.ts'
const MUTATIONS = [
  [
    'save drops the first position',
    F,
    'positions: positions.map((p) => {',
    'positions: positions.slice(1).map((p) => {',
  ],
  [
    'load never overrides position 1',
    F,
    'if (id !== shippedAt(slot)) overrides[slot] = id',
    'if (id !== shippedAt(slot) && slot > 0) overrides[slot] = id',
  ],
  [
    'load ignores the file sound when the name matches',
    F,
    'const id = place(name, instrument)',
    'const id = place(name, file.positions[0].instrument)',
  ],
  ['size limit gone', F, 'if (bytes > BANK_FILE_MAX_BYTES)', 'if (false)'],
  [
    'truncated JSON reported as another file',
    F,
    "return fail('Not a valid JSON file.')",
    "return fail('Not a CV2612 bank file.')",
  ],
  [
    'any version read',
    F,
    '    v.version !== BANK_FILE_VERSION &&\n    v.version !== PRE_SSG_BANK_FILE_VERSION\n',
    '    false\n',
  ],
  [
    'a version 1 file loads without SSG-EG',
    F,
    '      ? withSsgOff(v.positions)\n',
    '      ? v.positions\n',
  ],
  [
    'a bank using SSG-EG saved as version 1',
    F,
    '    ? BANK_FILE_VERSION\n    : PRE_SSG_BANK_FILE_VERSION,',
    '    ? PRE_SSG_BANK_FILE_VERSION\n    : PRE_SSG_BANK_FILE_VERSION,',
  ],
  [
    'a bank without SSG-EG saved as version 2',
    F,
    '    ? BANK_FILE_VERSION\n    : PRE_SSG_BANK_FILE_VERSION,',
    '    ? BANK_FILE_VERSION\n    : BANK_FILE_VERSION,',
  ],
  ['unknown fields pass', F, 'if (extra.length) return', 'if (false) return'],
  [
    'count not checked against the positions',
    F,
    '!Array.isArray(positions) || positions.length !== count',
    '!Array.isArray(positions)',
  ],
  [
    'count past the module bank accepted',
    F,
    '(count as number) > BANK_CAPACITY',
    '(count as number) > BANK_CAPACITY + 1',
  ],
  [
    'instrument fields not checked',
    F,
    'read.push(checkInstrument(p))',
    'read.push(p as SharedInstrument)',
  ],
  [
    'old backup takes the factory bank',
    P,
    'bank: { ...current.bank, overrides: { ...current.bank.overrides } },',
    'bank: restored.bank,',
  ],
  [
    "old backup drops the current bank's instruments",
    P,
    '      library[id] = current.library[id]',
    '      library[id] = library[id]',
  ],
  [
    'every backup said to carry a bank',
    P,
    'hasBank: v >= BANK_SINCE_VERSION,',
    'hasBank: true,',
  ],
  [
    'version 18 migration forgets the file',
    P,
    "bank: s.bank && { ...s.bank, name: '', file: '' },",
    "bank: s.bank && { ...s.bank, name: '' },",
  ],
  [
    'bank line without the file name',
    B,
    "    'your bank',\n    bank.file,",
    "    'your bank',",
  ],
  [
    'image misses the first position',
    B,
    'bankBytes(bank).forEach((b, i) => {',
    'bankBytes(bank).slice(1).forEach((b, i) => {',
  ],
]
const SUITE = ['--experimental-transform-types', 'scripts/test-bank-file.mjs']
const passes = () => {
  try {
    execFileSync('node', SUITE, { stdio: 'ignore' })
    return true
  } catch {
    return false
  }
}

if (!passes()) throw new Error('test-bank-file fails unmutated: fix it first')
const survived = []
for (const [name, file, from, to] of MUTATIONS) {
  const orig = readFileSync(file, 'utf8')
  const n = orig.split(from).length - 1
  if (n !== 1)
    throw new Error(`mutation "${name}" matches ${n} times in ${file}`)
  writeFileSync(file, orig.replace(from, to))
  try {
    const alive = passes()
    console.log(`${alive ? 'SURVIVED' : 'killed  '} ${name}`)
    if (alive) survived.push(name)
  } finally {
    writeFileSync(file, orig)
  }
}
console.log(
  `\n${MUTATIONS.length - survived.length}/${MUTATIONS.length} killed`,
)
if (survived.length) process.exit(1)
