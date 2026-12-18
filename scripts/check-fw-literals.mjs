// Firmware facts reach src/ through the *.gen.ts files cv2612_fw writes, never retyped. Fails on:
// a declaration named like a generated export, a distinctive generated value written as a literal,
// a literal channel/CC/setting value at a MIDI call, a CC number in user-facing text, and a literal firmware count.
import { readdirSync, readFileSync } from 'node:fs'
import { join, relative } from 'node:path'

const ROOT = new URL('../', import.meta.url).pathname
const SRC = join(ROOT, 'src')

// [file, rule, literal, why]: each must match at least once, or it is stale
const ALLOWED = [
  [
    'src/utils/shareLink.ts',
    'count',
    '[0, 1, 2, 3]',
    'link format v2 is frozen at four operators: a firmware change must not reshape old links',
  ],
  [
    'src/monitor/charts.ts',
    'value',
    '1023',
    '10-bit ADC full scale of pitchRaw, not CV_MAX',
  ],
  [
    'src/monitor/format.ts',
    'value',
    '1023',
    '10-bit ADC full scale of pitchRaw, not CV_MAX',
  ],
  [
    'src/monitor/frames.ts',
    'value',
    '1024',
    'text buffer cap, not EEPROM_BYTES',
  ],
  ['src/utils/bankFile.ts', 'value', '1024', 'bytes per KB, not EEPROM_BYTES'],
  [
    'src/diagnostics/tuning.ts',
    'midi',
    '[0xb0 | ch, 64',
    'PEDAL_CC arrives in playModes.gen.ts with cv2612_editor#72',
  ],
  [
    'scripts/gen-midi-chart.mjs',
    'midi',
    'cc: 64',
    'PEDAL_CC arrives in playModes.gen.ts with cv2612_editor#72',
  ],
  [
    'scripts/gen-midi-chart.mjs',
    'prose',
    'CC64',
    'PEDAL_CC arrives in playModes.gen.ts with cv2612_editor#72',
  ],
  [
    'scripts/gen-midi-chart.mjs',
    'prose',
    'CC74',
    "a stock controller's CC in the warning, not one the module defines",
  ],
  [
    'src/utils/ispFlasher.ts',
    'value',
    '1024',
    'smallest plausible image, not EEPROM_BYTES',
  ],
]
// third-party formats and the chip itself: their numbers are not the firmware's
const OUT_OF_SCOPE = [
  'src/audio/ym2612.js',
  'src/utils/readDmp.ts',
  'src/utils/readFui.ts',
  'src/utils/readTfi.ts',
  'src/utils/readVgi.ts',
  'src/utils/writeDmp.ts',
  'src/icons.tsx',
]
// below this a value is too common to tell apart from an unrelated number
const DISTINCTIVE = 0x100

const walk = (dir) =>
  readdirSync(dir, { withFileTypes: true }).flatMap((e) =>
    e.isDirectory() ? walk(join(dir, e.name)) : [join(dir, e.name)],
  )
// scripts whose output tells users firmware facts
const EXTRA = ['scripts/gen-midi-chart.mjs'].map((f) => join(ROOT, f))
const files = [...walk(SRC), ...EXTRA]
const gen = files.filter((f) => f.endsWith('.gen.ts'))
const code = files.filter(
  (f) =>
    /\.(ts|tsx|js|mjs)$/.test(f) &&
    !f.endsWith('.gen.ts') &&
    !f.endsWith('.d.ts') &&
    !OUT_OF_SCOPE.includes(relative(ROOT, f)),
)
if (gen.length === 0) throw new Error(`no *.gen.ts under ${SRC}`)
if (code.length === 0) throw new Error(`no source files under ${SRC}`)

// comments and string text out, so only code is matched; line breaks kept for line numbers
const stripped = (text) =>
  text.replace(
    /\/\/[^\n]*|\/\*[\s\S]*?\*\/|'(?:\\.|[^'\\\n])*'|"(?:\\.|[^"\\\n])*"|`(?:\\.|[^`\\])*`/g,
    (m) =>
      m.startsWith('/') ? m.replace(/[^\n]/g, ' ') : m.replace(/[^\n]/g, '_'),
  )
const commentsOnly = (text) =>
  text.replace(
    /\/\/[^\n]*|\/\*[\s\S]*?\*\/|'(?:\\.|[^'\\\n])*'|"(?:\\.|[^"\\\n])*"|`(?:\\.|[^`\\])*`/g,
    (m) => (m.startsWith('/') ? m.replace(/[^\n]/g, ' ') : m),
  )
const num = (s) => (/^0x/i.test(s) ? Number.parseInt(s, 16) : Number(s))

const names = new Map()
const values = new Map()
for (const f of gen) {
  const text = readFileSync(f, 'utf8')
  for (const [, name, lit] of text.matchAll(
    /^\s*(?:export const )?([A-Z][A-Z0-9_]*)\s*[=:]\s*(0x[0-9a-fA-F]+|\d+)\b/gm,
  )) {
    names.set(name, relative(ROOT, f))
    const v = num(lit)
    if (v >= DISTINCTIVE)
      values.set(v, [
        ...(values.get(v) ?? []),
        `${name} (${relative(ROOT, f)})`,
      ])
  }
}
if (names.size < 50)
  throw new Error(
    `read ${names.size} generated names: is the export pattern still matching?`,
  )

const COUNTS = [
  'PATCHES_COUNT',
  'CHANNELS_COUNT',
  'OPERATORS_COUNT',
  'MOD_AXES',
  'MAX_VOICES',
  'SEQ_STEP_SLOTS',
]
const countValues = new Set()
for (const n of COUNTS) {
  const f = names.get(n)
  if (!f) throw new Error(`${n} is not exported by any *.gen.ts`)
  const m = readFileSync(join(ROOT, f), 'utf8').match(
    new RegExp(`export const ${n} = (\\d+)`),
  )
  countValues.add(Number(m[1]))
}

const LIT = String.raw`(?:0x[0-9a-fA-F]+|\d+)`
// the arguments of a MIDI send that must name what they mean: [call, positions]
const MIDI_CALLS = [
  ['sendCC', [0, 1]],
  ['sendCCTo', [1, 2]],
  ['sendMidiCmd', [0]],
  ['settingCC', [1]],
  ['cmd', [0]],
]

const hits = []
const allowedHits = new Map(ALLOWED.map((a) => [a, 0]))
const report = (file, line, rule, literal, why) => {
  const allow = ALLOWED.find(
    ([f, r, l]) => f === file && r === rule && l === literal,
  )
  if (allow) allowedHits.set(allow, allowedHits.get(allow) + 1)
  else hits.push(`${file}:${line}: ${rule}: ${literal} — ${why}`)
}

for (const f of code) {
  const file = relative(ROOT, f)
  const raw = readFileSync(f, 'utf8')
  const text = stripped(raw)
  const lineOf = (i) => text.slice(0, i).split('\n').length

  const quoted = commentsOnly(raw)
  for (const q of quoted.matchAll(
    /'(?:\\.|[^'\\\n])*'|"(?:\\.|[^"\\\n])*"|`(?:\\.|[^`\\])*`/g,
  ))
    for (const m of q[0].matchAll(/\bCCs? ?(\d+)/g))
      report(
        file,
        lineOf(q.index + m.index),
        'prose',
        `CC${m[1]}`,
        'a CC number typed into text; interpolate the generated constant',
      )

  for (const m of text.matchAll(
    new RegExp(
      String.raw`\bcc:\s*${LIT}\b|\[\s*0x[bB]0\s*\|[^,\]]*,\s*${LIT}\b`,
      'g',
    ),
  ))
    report(
      file,
      lineOf(m.index),
      'midi',
      m[0].replace(/\s+/g, ' '),
      'a CC number written as a literal',
    )

  for (const m of text.matchAll(
    /\b(?:const|let|var)\s+([A-Z][A-Z0-9_]*)\s*[:=]/g,
  ))
    if (names.has(m[1]))
      report(
        file,
        lineOf(m.index),
        'name',
        m[1],
        `declared again; import it from ${names.get(m[1])}`,
      )

  for (const m of text.matchAll(
    new RegExp(String.raw`(?<![\w.])${LIT}\b`, 'g'),
  )) {
    const v = num(m[0])
    if (values.has(v))
      report(
        file,
        lineOf(m.index),
        'value',
        m[0],
        `is ${values.get(v).join(', ')}`,
      )
  }

  for (const [call, positions] of MIDI_CALLS)
    for (const m of text.matchAll(
      new RegExp(String.raw`\b${call}\(([^()]*)\)`, 'g'),
    )) {
      const args = m[1].split(',').map((a) => a.trim())
      for (const p of positions)
        if (new RegExp(`^-?${LIT}$`).test(args[p] ?? ''))
          report(
            file,
            lineOf(m.index),
            'midi',
            `${call}(${m[1]})`,
            `argument ${p + 1} is a bare number`,
          )
    }

  for (const m of text.matchAll(
    new RegExp(
      String.raw`\{\s*length:\s*(${LIT})\s*\}|\bArray\(\s*(${LIT})\s*\)|\[0(?:,\s*\d+)+\]`,
      'g',
    ),
  )) {
    const n = m[1] ?? m[2]
    const isTuple = n === undefined
    const count = isTuple ? m[0].split(',').length : num(n)
    const ascending =
      !isTuple ||
      m[0]
        .slice(1, -1)
        .split(',')
        .every((x, i) => Number(x) === i)
    if (ascending && countValues.has(count))
      report(
        file,
        lineOf(m.index),
        'count',
        m[0].replace(/\s+/g, ' '),
        `${count} is a firmware count (${COUNTS.join(', ')})`,
      )
  }
}

const stale = [...allowedHits]
  .filter(([, n]) => n === 0)
  .map(([a]) => a.slice(0, 3).join(' '))
if (stale.length)
  hits.push(...stale.map((s) => `allowlist entry matches nothing: ${s}`))
if (hits.length) {
  console.log(hits.map((h) => `FAIL ${h}`).join('\n'))
  process.exit(1)
}
console.log(
  `ok - ${code.length} source files hold no firmware literal (${names.size} generated names, ${values.size} distinctive values, ${ALLOWED.length} allowed, ${OUT_OF_SCOPE.length} files out of scope)`,
)
