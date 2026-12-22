// npm test: every suite in turn, a line each, the failures' output, and a summary.
// node scripts/run-tests.mjs [--bail] [--browser] [name ...]   (a name runs only the suites containing it)
import { spawn } from 'node:child_process'
import { readdirSync } from 'node:fs'

import { BROWSER_SUITES, SUITES } from './suites.mjs'

// its own CI step: runs suites against mutants
const ELSEWHERE = new Set(['scripts/test-mutations.mjs'])
const TIMEOUT_MS = 300_000
// test-browser.mjs alone takes minutes, longer under BROWSER_COVERAGE
const BROWSER_TIMEOUT_MS = 1_800_000
// the tools, not the editor: NODE_V8_COVERAGE would only record tsc and biome
const UNMEASURED = new Set(['lint', 'typecheck'])
const { NODE_V8_COVERAGE: _, ...QUIET_ENV } = process.env

const wired = new Set(
  [...SUITES, ...BROWSER_SUITES].flatMap(([, ...cmd]) => cmd),
)
const orphans = readdirSync(new URL('.', import.meta.url))
  .filter((f) => /^test-.*\.mjs$/.test(f))
  .map((f) => `scripts/${f}`)
  .filter((f) => !wired.has(f) && !ELSEWHERE.has(f))

const args = process.argv.slice(2)
const bail = args.includes('--bail')
const names = args.filter((a) => !a.startsWith('--'))
const pool = args.includes('--browser') ? BROWSER_SUITES : SUITES
const picked = names.length
  ? pool.filter(([name]) => names.some((n) => name.includes(n)))
  : pool
if (!picked.length) {
  console.error(`no suite matches ${names.join(', ')}`)
  process.exit(2)
}

const run = ([name, cmd, ...argv]) =>
  new Promise((resolve) => {
    const t0 = performance.now()
    const child = spawn(cmd, argv, {
      stdio: ['ignore', 'pipe', 'pipe'],
      env: UNMEASURED.has(name) ? QUIET_ENV : process.env,
    })
    let out = ''
    child.stdout.on('data', (d) => {
      out += d
    })
    child.stderr.on('data', (d) => {
      out += d
    })
    // SIGTERM first: a browser suite's exit handler kills its Chrome and vite, which hold the build lock
    const timer = setTimeout(
      () => {
        child.kill('SIGTERM')
        setTimeout(() => child.kill('SIGKILL'), 10_000).unref()
      },
      pool === BROWSER_SUITES ? BROWSER_TIMEOUT_MS : TIMEOUT_MS,
    )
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
