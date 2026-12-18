// npm test: every suite in turn, a line each, the failures' output, and a summary.
// node scripts/run-tests.mjs [--bail] [name ...]   (a name runs only the suites containing it)
import { spawn } from 'node:child_process'
import { readdirSync } from 'node:fs'

const TS = '--experimental-transform-types'
const BIN = 'node_modules/.bin'
const SUITES = [
  ['lint', `${BIN}/biome`, 'check', '--error-on-warnings', 'src', 'scripts'],
  ['typecheck', `${BIN}/tsc`, '--noEmit', '-p', '.'],
  ['import', 'node', TS, 'scripts/test-import.mjs'],
  ['frames', 'node', 'scripts/test-frames.mjs'],
  ['checklist', 'node', 'scripts/test-checklist.mjs'],
  ['calibration', 'node', 'scripts/test-calibration.mjs'],
  ['cal-wizard', 'node', 'scripts/test-cal-wizard.mjs'],
  ['uncalibrated-capture', 'node', 'scripts/sim-uncalibrated-capture.mjs'],
  ['monitor-parser', 'node', 'scripts/test-monitor-parser.mjs'],
  ['ispflasher', 'node', 'scripts/test-ispflasher.mjs'],
  ['midiflasher', 'node', 'scripts/test-midiflasher.mjs'],
  ['loopback', 'node', 'scripts/test-loopback.mjs'],
  ['catalog', 'node', 'scripts/test-catalog.mjs'],
  ['changelog', 'node', 'scripts/test-changelog.mjs'],
  ['share-link', 'node', TS, 'scripts/test-share-link.mjs'],
  ['module-pitch', 'node', TS, 'scripts/test-module-pitch.mjs'],
  ['algorithm-drawing', 'node', TS, 'scripts/test-algorithm-drawing.mjs'],
  ['voice-alloc', 'node', TS, 'scripts/test-voice-alloc.mjs'],
  ['settings-options', 'node', TS, 'scripts/test-settings-options.mjs'],
  ['param-display', 'node', TS, 'scripts/test-param-display.mjs'],
  ['copy-name', 'node', TS, 'scripts/test-copy-name.mjs'],
  ['follow', 'node', TS, 'scripts/test-follow.mjs'],
  ['patch-file', 'node', TS, 'scripts/test-patch-file.mjs'],
  ['file-fuzz', 'node', TS, 'scripts/test-file-fuzz.mjs'],
  ['metamorphic', 'node', TS, 'scripts/test-metamorphic.mjs'],
  ['one-x', 'node', 'scripts/test-one-x.mjs'],
  ['one-escape', 'node', 'scripts/test-one-escape.mjs'],
  ['midi-io-replay', 'node', TS, 'scripts/test-midi-io-replay.mjs'],
  ['midi-queue', 'node', TS, 'scripts/test-midi-queue.mjs'],
  ['isp-fuses', 'node', 'scripts/test-isp-fuses.mjs'],
  ['flash-scenarios', 'node', 'scripts/test-flash-scenarios.mjs'],
  ['system', 'node', 'scripts/test-system.mjs'],
  ['licenses', 'node', 'scripts/test-licenses.mjs'],
  ['names', 'node', TS, 'scripts/test-names.mjs'],
  ['manual-engine', 'node', 'scripts/gen-manual-engine.mjs', '--check'],
  ['opn2', 'node', TS, 'scripts/test-opn2.mjs'],
  ['ym2612', 'node', TS, 'scripts/test-ym2612.mjs'],
  ['persist', 'node', TS, 'scripts/test-persist.mjs'],
  ['bank', 'node', TS, 'scripts/test-bank.mjs'],
  ['bank-file', 'node', TS, 'scripts/test-bank-file.mjs'],
  ['bank-e2e', 'node', TS, 'scripts/test-bank-e2e.mjs'],
  ['instrument-oracle', 'node', TS, 'scripts/test-instrument-oracle.mjs'],
  ['io-roundtrip', 'node', TS, 'scripts/test-io-roundtrip.mjs'],
  ['tuning', 'node', TS, 'scripts/test-tuning.mjs'],
  ['chip-layout', 'node', TS, 'scripts/test-chip-layout.mjs'],
  ['crc-vectors', 'node', 'scripts/gen-crc-vectors.mjs'],
  ['sync-stream', 'node', TS, 'scripts/gen-sync-stream.mjs'],
  ['app-update', 'node', 'scripts/test-app-update.mjs'],
  ['midi-access', 'node', 'scripts/test-midi-access.mjs'],
  ['storage', 'node', TS, 'scripts/test-storage.mjs'],
  ['categories', 'node', TS, 'scripts/test-categories.mjs'],
  ['scene-presets', 'node', TS, 'scripts/test-scene-presets.mjs'],
  ['tab-owner', 'node', TS, 'scripts/test-tab-owner.mjs'],
  ['rescue', 'node', TS, 'scripts/test-rescue.mjs'],
  ['local-date', 'node', TS, 'scripts/test-local-date.mjs'],
  ['name-rule', 'node', TS, 'scripts/test-name-rule.mjs'],
  ['user-name', 'node', 'scripts/test-user-name.mjs'],
  ['error-handling', 'node', 'scripts/test-error-handling.mjs'],
  ['manual-svg', 'node', 'scripts/test-manual-svg.mjs'],
  ['manual-assets', 'node', 'scripts/test-manual-assets.mjs'],
  ['manual-panel', 'node', 'scripts/test-manual-panel.mjs'],
  ['manual-facts', 'node', 'scripts/test-manual-facts.mjs'],
  ['manual-coverage', 'node', TS, 'scripts/test-manual-coverage.mjs'],
  ['manual-questions', 'node', 'scripts/test-manual-questions.mjs'],
  ['colours', 'node', 'scripts/test-colours.mjs'],
  ['internal-refs', 'node', 'scripts/test-internal-refs.mjs'],
]
// need a built app and Chrome: npm run test:browser, npm run test:browser-flash
const ELSEWHERE = new Set([
  'scripts/test-browser.mjs',
  'scripts/test-browser-flash.mjs',
])
const TIMEOUT_MS = 300_000

const wired = new Set(SUITES.flatMap(([, ...cmd]) => cmd))
const orphans = readdirSync(new URL('.', import.meta.url))
  .filter((f) => /^test-.*\.mjs$/.test(f))
  .map((f) => `scripts/${f}`)
  .filter((f) => !wired.has(f) && !ELSEWHERE.has(f))

const args = process.argv.slice(2)
const bail = args.includes('--bail')
const names = args.filter((a) => !a.startsWith('--'))
const picked = names.length
  ? SUITES.filter(([name]) => names.some((n) => name.includes(n)))
  : SUITES
if (!picked.length) {
  console.error(`no suite matches ${names.join(', ')}`)
  process.exit(2)
}

const run = ([name, cmd, ...argv]) =>
  new Promise((resolve) => {
    const t0 = performance.now()
    const child = spawn(cmd, argv, { stdio: ['ignore', 'pipe', 'pipe'] })
    let out = ''
    child.stdout.on('data', (d) => {
      out += d
    })
    child.stderr.on('data', (d) => {
      out += d
    })
    const timer = setTimeout(() => child.kill('SIGKILL'), TIMEOUT_MS)
    const done = (code, why) => {
      clearTimeout(timer)
      resolve({ name, code, why, out, s: (performance.now() - t0) / 1000 })
    }
    child.on('error', (e) => done(-1, e.message))
    child.on('close', (code, signal) =>
      done(code ?? -1, signal ? `killed by ${signal}` : `exit ${code}`),
    )
  })

const lastLine = (out) =>
  out
    .split('\n')
    .map((l) => l.trim())
    .filter((l) => l && !/ExperimentalWarning|--trace-warnings/.test(l))
    .at(-1) ?? ''

const failed = []
const skips = []
for (const suite of picked) {
  const r = await run(suite)
  for (const l of r.out.split('\n'))
    if (/\bSKIPPED\b/.test(l)) skips.push(`${r.name}: ${l.trim()}`)
  if (r.code === 0) {
    console.log(`ok   ${r.name} (${r.s.toFixed(1)}s) ${lastLine(r.out)}`)
    continue
  }
  failed.push(r.name)
  console.log(`FAIL ${r.name} (${r.why}, ${r.s.toFixed(1)}s)\n${r.out}`)
  if (bail) break
}

console.log(
  `\n${picked.length - failed.length} of ${picked.length} suites passed`,
)
if (skips.length)
  console.log(`${skips.length} checks skipped:\n  ${skips.join('\n  ')}`)
if (orphans.length)
  console.log(`not wired into this runner: ${orphans.join(', ')}`)
if (failed.length) console.log(`FAILED: ${failed.join(', ')}`)
process.exit(failed.length || orphans.length ? 1 : 0)
