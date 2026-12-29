/*
 * Mutation check of the ICSP flash tests: each mutation breaks one rule of the flasher and
 * the suites must fail. A mutation that does not match exactly once is an error, not a skip.
 * npm run test:mutate-flash (node suites), npm run test:mutate-flash -- --browser (System in Chrome)
 */
import { execFileSync } from 'node:child_process'
import { readFileSync, writeFileSync } from 'node:fs'

const F = 'src/utils/ispFlasher.ts'
const C = 'src/flasher/firmwareCatalog.ts'
const MUTATIONS = [
  [
    'public page offers every beta',
    C,
    'const beta = releases.findIndex((f) => f.dev)',
    'const beta = releases.findIndex((f) => f.dev && false)',
  ],
  [
    'public page offers a beta older than the stable',
    C,
    '(stable < 0 || beta < stable)',
    '(stable < 0 || beta !== stable)',
  ],
  [
    'public page puts the beta first',
    C,
    '    ...(stable >= 0 ? [releases[stable]] : []),\n    ...(beta >= 0 && (stable < 0 || beta < stable) ? [releases[beta]] : []),',
    '    ...(beta >= 0 && (stable < 0 || beta < stable) ? [releases[beta]] : []),\n    ...(stable >= 0 ? [releases[stable]] : []),',
  ],
  [
    'public page offers dev and test builds',
    C,
    'const releases = newestFirst.filter(isRelease)',
    'const releases = newestFirst',
  ],
  [
    'catalog order unchecked',
    C,
    'versionKey(c.firmwares[i].version) >\n      versionKey(c.firmwares[i - 1].version)',
    'false',
  ],
  [
    'EESAVE never programmed for the erase',
    F,
    "await setHfuse(hfuseBefore & ~BOARD_HFUSE_EESAVE, 'hfuse (EESAVE)')",
    "await setHfuse(hfuseBefore, 'hfuse (EESAVE)')",
  ],
  [
    'clock set before the bootloader is written',
    F,
    "      await write(bootPages, 'bootloader')\n",
    "      await setClock()\n      await write(bootPages, 'bootloader')\n",
  ],
  [
    'bootloader verify ignored',
    F,
    "if (await verify(bootPages, 'verify bootloader'))",
    "if ((await verify(bootPages, 'verify bootloader')) && false)",
  ],
  [
    'page 0 written with the app pages',
    F,
    'pages.filter((a) => a > 0 && a < BOOT_START)',
    'pages.filter((a) => a >= 0 && a < BOOT_START)',
  ],
  [
    'app verify ignored',
    F,
    '      // page 0 stays erased: the bootloader keeps the module in update mode\n      if (bad)',
    '      // page 0 stays erased: the bootloader keeps the module in update mode\n      if (bad && false)',
  ],
  [
    'claims "bootloader" from the erase on',
    F,
    "    chip = 'needs-icsp'\n    await stk.chipErase()",
    "    chip = 'bootloader'\n    await stk.chipErase()",
  ],
  [
    'hfuse not restored after a failure',
    F,
    'if (hfuseBefore >= 0 && hfuseNow !== target)',
    'if (false)',
  ],
  [
    'final hfuse leaves EESAVE programmed',
    F,
    "await setHfuse(hfuseAfter, 'hfuse')",
    "await setHfuse(hfuseAfter & ~BOARD_HFUSE_EESAVE, 'hfuse')",
  ],
  [
    'reset does not clobber the magic',
    F,
    "if (eeprom === 'reset') await clobberMagic(stk)",
    '',
  ],
  [
    'legacy calibration not rescued',
    F,
    'if (mustRescueLegacyCalibration(magic, calMagic)) {',
    'if (false) {',
  ],
  [
    'calibrated flag inverted',
    F,
    'u16(await stk.readEeprom(CAL_MAGIC_ADDRESS, 2)) === CAL_MAGIC',
    'u16(await stk.readEeprom(CAL_MAGIC_ADDRESS, 2)) !== CAL_MAGIC',
  ],
  [
    'Read module: clock always fine',
    F,
    'clockOk: lfuse === LFUSE_16MHZ_XTAL,',
    'clockOk: true,',
  ],
  [
    'brown-out fuse never written',
    F,
    "if (fuseMatches('efuse', efuseBefore, BOARD_EFUSE)) return",
    'return',
  ],
  [
    'brown-out fuse written before the bootloader verifies',
    F,
    "      await write(bootPages, 'bootloader')\n",
    "      await setBrownOut()\n      await write(bootPages, 'bootloader')\n",
  ],
  [
    'fuse read-back ignored',
    F,
    'if (!fuseMatches(fuse, got, v))',
    'if (false)',
  ],
  [
    'Read module: brown-out always fine',
    F,
    "brownOutOk: fuseMatches('efuse', efuse, BOARD_EFUSE),",
    'brownOutOk: true,',
  ],
  [
    'the fake Uno times its optiboot window on the wall clock',
    'scripts/fake-isp-chip.mjs',
    'const now = opts.now ?? Date.now',
    'const now = Date.now',
  ],
  [
    'the reply deadline on the wall clock',
    F,
    'const dl = paceNow() + timeoutMs\n    while (this.buf.length < n && paceNow() < dl)',
    'const dl = Date.now() + timeoutMs\n    while (this.buf.length < n && Date.now() < dl)',
  ],
  [
    'an app overlapping the bootloader accepted',
    C,
    'if (touches && !sameBoot(img, boot))',
    'if (false)',
  ],
]
const NODE_SUITES = [
  ['node', ['scripts/test-flash-scenarios.mjs']],
  ['node', ['scripts/test-isp-fuses.mjs']],
  ['node', ['scripts/test-catalog.mjs']],
]
// --browser: the System page's own mutations, against the built editor in Chrome (minutes each)
const BROWSER = process.argv.includes('--browser')
const UI = 'src/flasher/FirmwareFlasher.tsx'
const BROWSER_MUTATIONS = [
  [
    'the button keeps the ICSP label on both routes',
    UI,
    '{flashLabel(route)}',
    "{flashLabel('icsp')}",
  ],
  [
    'the button keeps the MIDI label on both routes',
    UI,
    '{flashLabel(route)}',
    "{flashLabel('midi')}",
  ],
]
const SUITES = BROWSER
  ? [
      [
        'node',
        ['--experimental-transform-types', 'scripts/test-browser-flash.mjs'],
      ],
    ]
  : NODE_SUITES
const ACTIVE = BROWSER ? BROWSER_MUTATIONS : MUTATIONS
const passes = () =>
  SUITES.every(([cmd, args]) => {
    try {
      execFileSync(cmd, args, {
        stdio: 'ignore',
        env: { ...process.env, FUZZ_SECONDS: '4' },
      })
      return true
    } catch {
      return false
    }
  })

if (!passes()) throw new Error('the suites fail unmutated: fix them first')
const survived = []
for (const [name, file, from, to] of ACTIVE) {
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
console.log(`\n${ACTIVE.length - survived.length}/${ACTIVE.length} killed`)
if (survived.length) process.exit(1)
