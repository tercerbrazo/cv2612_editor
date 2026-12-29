// V8 line coverage of src/: no file may gain uncovered lines over scripts/coverage-baseline.json.
// node scripts/coverage.mjs unit|browser DIR [--update|--report]  |  --least DIR...

import assert from 'node:assert/strict'
import { readdirSync, readFileSync } from 'node:fs'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { writeJson } from './biome-json.mjs'
import { missingCoverage } from './suites.mjs'

const ROOT = new URL('../', import.meta.url)
const BASELINE = new URL('scripts/coverage-baseline.json', ROOT)
const SUITES = ['unit', 'browser']
// the stores, encoders and decoders the least-covered list ranks; components are left to the browser
const LOGIC = /^src\/(?!.*\.tsx$).*\.(ts|js)$|^src\/context\.tsx$/
const TOP = Number(process.env.COVERAGE_TOP) || 20
const IGNORED_LINE = /^\s*(\/\/.*|\/\*.*|\*.*|)$/

const rel = (url) => {
  const path = fileURLToPath(url)
  const root = fileURLToPath(ROOT)
  return path.startsWith(root) ? path.slice(root.length) : null
}
const counted = (path) => path && /^src\/.*\.(ts|tsx|js|mjs)$/.test(path)

const B64 = Object.fromEntries(
  [...'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/'].map(
    (c, i) => [c, i],
  ),
)
// [genLine, genCol, source, line, col] for every segment that names a source
const decode = (mappings) => {
  const out = []
  let src = 0
  let line = 0
  let col = 0
  mappings.split(';').forEach((group, genLine) => {
    let genCol = 0
    for (const seg of group.split(',')) {
      if (!seg) continue
      const v = []
      let shift = 0
      let value = 0
      for (const c of seg) {
        const d = B64[c]
        assert.ok(d !== undefined, `source map: bad base64 '${c}'`)
        value += (d & 31) << shift
        if (d & 32) shift += 5
        else {
          v.push(value & 1 ? -(value >>> 1) : value >>> 1)
          value = 0
          shift = 0
        }
      }
      genCol += v[0]
      if (v.length < 4) continue
      src += v[1]
      line += v[2]
      col += v[3]
      out.push([genLine, genCol, src, line, col])
    }
  })
  return out
}

// count at every generated offset: ranges painted outermost first, so the innermost one wins
const paint = (functions, length) => {
  const counts = new Float64Array(length)
  const ranges = functions
    .flatMap((f) => f.ranges)
    .sort(
      (a, b) =>
        a.startOffset - b.startOffset ||
        b.endOffset - b.startOffset - (a.endOffset - a.startOffset),
    )
  for (const r of ranges)
    counts.fill(r.count, r.startOffset, Math.min(r.endOffset, length))
  return counts
}

const files = new Map() // path → { text, lines: Map<line, hit>, funcs: Map<start, {a, b}> }
const fileOf = (path) => {
  if (!files.has(path)) {
    const text = readFileSync(new URL(path, ROOT), 'utf8').split('\n')
    files.set(path, { text, lines: new Map(), funcs: new Map() })
  }
  return files.get(path)
}

// one script V8 ran: its functions, its generated line lengths and the map back to the sources
const addScript = ({ functions, lineLengths, map, url }) => {
  const starts = [0]
  for (const n of lineLengths) starts.push(starts.at(-1) + n + 1)
  const length = starts.at(-1)
  const counts = paint(functions, length)
  const sources = map.sources.map((s) => {
    try {
      return rel(new URL(s, url))
    } catch {
      return null
    }
  })
  const segs = decode(map.mappings)
    .map(([gl, gc, s, l, c]) => [starts[gl] + gc, sources[s], l, c])
    .filter(([off, path]) => off < length && counted(path))
    .sort((x, y) => x[0] - y[0])
  for (const [off, path, line] of segs) {
    const f = fileOf(path)
    if (IGNORED_LINE.test(f.text[line] ?? '')) continue
    f.lines.set(line, (f.lines.get(line) ?? false) || counts[off] > 0)
  }
  // a function's span: the segments its range covers, in its own source file
  let i = 0
  const firstAt = (off) => {
    let lo = 0
    let hi = segs.length
    while (lo < hi) {
      const mid = (lo + hi) >> 1
      if (segs[mid][0] < off) lo = mid + 1
      else hi = mid
    }
    return lo
  }
  for (const fn of functions) {
    const { startOffset, endOffset } = fn.ranges[0]
    if (
      !fn.functionName ||
      fn.functionName.startsWith('<') ||
      startOffset === 0
    )
      continue
    i = firstAt(startOffset)
    const j = firstAt(endOffset)
    if (i >= j || !segs[i][1]) continue
    const path = segs[i][1]
    const inside = segs.slice(i, j).filter((s) => s[1] === path)
    const a = Math.min(...inside.map((s) => s[2]))
    const b = Math.max(...inside.map((s) => s[2]))
    // the same function from another loader or a minified bundle starts within a line of it
    const funcs = fileOf(path).funcs
    const same = [...funcs.values()].find((g) => Math.abs(g.a - a) <= 1)
    if (same) {
      same.a = Math.min(same.a, a)
      same.b = Math.max(same.b, b)
    } else funcs.set(a, { a, b })
  }
}

// a script with no source map: each line maps to itself
const identity = (text) => ({
  sources: [''],
  mappings: text
    .split('\n')
    .map((_, k) => (k ? 'AACA' : 'AAAA'))
    .join(';'),
})

const load = (dir) => {
  let scripts = 0
  for (const name of readdirSync(dir).filter((n) => n.endsWith('.json'))) {
    const d = JSON.parse(readFileSync(new URL(name, pathToFileURL(`${dir}/`))))
    const maps = d['source-map-cache'] ?? {}
    for (const r of d.result) {
      const browser = d.bundles?.[r.url]
      if (browser) {
        addScript({ ...r, ...browser, url: browser.base })
        scripts++
        continue
      }
      if (!r.url.startsWith('file:') || !counted(rel(r.url))) continue
      const cached = maps[r.url]
      if (cached)
        addScript({
          ...r,
          lineLengths: cached.lineLengths,
          map: cached.data,
          url: r.url,
        })
      else {
        const text = readFileSync(new URL(r.url), 'utf8')
        addScript({
          ...r,
          lineLengths: text.split('\n').map((l) => l.length),
          map: identity(text),
          url: r.url,
        })
      }
      scripts++
    }
  }
  return scripts
}

const pct = (hit, n) => (n ? Math.round((10000 * hit) / n) / 100 : 100)
// the total is always derived from the files, never stored: a hand-edited one drifted from them
const sumFiles = (fs) => {
  const v = Object.values(fs)
  const n = v.reduce((a, f) => a + f.lines, 0)
  const missed = v.reduce((a, f) => a + f.missed, 0)
  return { line: pct(n - missed, n), lines: n, missed }
}
const summary = () => {
  const out = {}
  for (const [path, f] of [...files].sort()) {
    const v = [...f.lines.values()]
    const h = v.filter(Boolean).length
    out[path] = {
      line: pct(h, v.length),
      lines: v.length,
      missed: v.length - h,
    }
  }
  return { total: sumFiles(out), files: out }
}
const allSources = () =>
  readdirSync(new URL('src/', ROOT), { recursive: true })
    .map((f) => `src/${f}`)
    .filter((f) => counted(f) && !f.endsWith('.d.ts'))
    .sort()

const least = () =>
  [...files]
    .filter(([path]) => LOGIC.test(path))
    .flatMap(([path, f]) =>
      [...f.funcs.values()].map(({ a, b }) => {
        const span = [...f.lines].filter(([l]) => l >= a && l <= b)
        const missed = span.filter(([, h]) => !h).length
        // named by its source line: a bundle's function names are minified
        const name = f.text[a].trim().slice(0, 70)
        return { path, name, line: a + 1, missed, n: span.length }
      }),
    )
    .filter((r) => r.missed)
    .sort((x, y) => y.missed - x.missed || x.n - y.n)

const printLeast = () => {
  const rows = least()
  console.log(
    `\nleast-covered logic functions: ${Math.min(TOP, rows.length)} of ${rows.length} with a line never run`,
  )
  for (const r of rows.slice(0, TOP))
    console.log(
      `  ${String(r.missed).padStart(3)} lines missed  ${pct(
        r.n - r.missed,
        r.n,
      )
        .toFixed(2)
        .padStart(
          6,
        )}% of ${String(r.n).padStart(3)}  ${r.path}:${r.line}  ${r.name}`,
    )
}

const args = process.argv.slice(2)
if (args[0] === '--least') {
  const dirs = args.slice(1)
  assert.ok(dirs.length, 'usage: coverage.mjs --least DIR...')
  for (const d of dirs)
    assert.ok(load(d) > 0, `${d}: no src/ script in its coverage`)
  printLeast()
  process.exit(0)
}
const [suite, dir] = args
assert.ok(
  SUITES.includes(suite) && dir,
  'usage: coverage.mjs unit|browser DIR [--update | --report | --missed FILE,...]',
)
// line attribution follows the bundler and V8: a stale node_modules measured 9855 browser lines, CI 10713
const LOCK = readFileSync(new URL('yarn.lock', ROOT), 'utf8')
const toolchain = { node: process.versions.node.split('.')[0] }
for (const pkg of ['vite', 'rollup', 'typescript']) {
  const locked = LOCK.match(
    new RegExp(`^"${pkg}@npm:[^"]*":\\n  version: (\\S+)`, 'm'),
  )?.[1]
  const installed = JSON.parse(
    readFileSync(new URL(`node_modules/${pkg}/package.json`, ROOT), 'utf8'),
  ).version
  assert.ok(locked, `yarn.lock has no ${pkg} entry`)
  assert.equal(
    installed,
    locked,
    `node_modules/${pkg} is ${installed}, yarn.lock pins ${locked}: run YARN_NODE_LINKER=node-modules yarn install`,
  )
  toolchain[pkg] = locked
}
if (suite === 'browser') {
  const missing = missingCoverage(readdirSync(dir))
  assert.deepEqual(
    missing,
    [],
    `${dir}: no coverage from ${missing.join(', ')}; run every browser suite with BROWSER_COVERAGE=${dir} (yarn test:browser-checks)`,
  )
}
const scripts = load(dir)
assert.ok(
  scripts > 0,
  `${dir}: no src/ script in its coverage (was NODE_V8_COVERAGE set?)`,
)
const { total, files: measured } = summary()
const notLoaded = allSources().filter((f) => !(f in measured))
for (const [path, s] of Object.entries(measured))
  console.log(
    `  ${s.line.toFixed(2).padStart(6)}% of ${String(s.lines).padStart(4)} lines  ${path}`,
  )
console.log(
  `${suite}: ${total.line}% of ${total.lines} lines in ${Object.keys(measured).length} files (${scripts} scripts); ${notLoaded.length} src files never loaded`,
)
printLeast()
const missedOf = args[args.indexOf('--missed') + 1]
if (args.includes('--missed')) {
  for (const path of missedOf.split(',')) {
    const f = files.get(path)
    assert.ok(f, `${path}: not measured by the ${suite} suite`)
    for (const [n, hit] of [...f.lines].sort((a, b) => a[0] - b[0]))
      if (!hit) console.log(`${path}:${n + 1}  ${f.text[n].trim()}`)
  }
  process.exit(0)
}
if (args.includes('--report')) process.exit(0)

const base = JSON.parse(readFileSync(BASELINE, 'utf8'))
if (args.includes('--update')) {
  base[suite] = { toolchain, files: measured, notLoaded }
  writeJson(BASELINE, base)
  console.log(`wrote scripts/coverage-baseline.json (${suite})`)
  process.exit(0)
}
const was = base[suite]
assert.ok(
  was,
  `scripts/coverage-baseline.json has no ${suite} entry: run with --update`,
)
assert.ok(
  !('total' in was),
  `scripts/coverage-baseline.json ${suite}.total: the total is derived from its files; delete it and rerun with --update`,
)
const bad = []
const up = []
if (JSON.stringify(was.toolchain) !== JSON.stringify(toolchain))
  bad.push(
    `toolchain ${JSON.stringify(toolchain)} is not the baseline's ${JSON.stringify(was.toolchain)}: its line counts do not compare; rebaseline with --update under CI's versions`,
  )
const cmp = (key, cur, old) => {
  if (!old) bad.push(`${key}: no baseline (new file? run --update)`)
  else if (!cur)
    bad.push(
      `${key}: in the baseline but not loaded by the ${suite} suite any more`,
    )
  // uncovered lines, not percentages: deleting covered code is not a loss, adding uncovered code is
  else if (cur.missed > old.missed)
    bad.push(`${key}: ${cur.missed} lines uncovered > baseline ${old.missed}`)
  else if (cur.missed < old.missed)
    up.push(`${key}: ${old.missed} -> ${cur.missed} lines uncovered`)
}
cmp('TOTAL', total, sumFiles(was.files))
for (const k of new Set([...Object.keys(measured), ...Object.keys(was.files)]))
  cmp(k, measured[k], was.files[k])
for (const u of up) console.log(`  above baseline: ${u}`)
if (up.length)
  console.log('coverage rose: raise the ratchet with --update and commit it')
if (bad.length) {
  console.log(`\nCOVERAGE BELOW THE RATCHET (${suite}):\n  ${bad.join('\n  ')}`)
  process.exit(1)
}
console.log(
  `ok - coverage (${suite}): ${Object.keys(measured).length} files and the total: no more uncovered lines than the baseline`,
)
