// What each firmware release understands, read from cv2612_fw's tags: the fw-gate registry is checked against it.
// node scripts/gen-fw-history.mjs <cv2612_fw checkout> [--check]
import { execFileSync } from 'node:child_process'
import { existsSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'

const OUT = new URL('fixtures/fw-protocol-history.json', import.meta.url)
const [fw, flag] = process.argv.slice(2)
if (!fw || !existsSync(join(fw, 'src', 'types.h')))
  throw new Error('usage: gen-fw-history.mjs <cv2612_fw checkout> [--check]')

const git = (...args) =>
  execFileSync('git', ['-C', fw, ...args], { encoding: 'utf8' })
// a file moved between releases: every src/*.h, concatenated
const headers = (ref) =>
  git('ls-tree', '--name-only', ref, 'src/')
    .split('\n')
    .filter((f) => f.endsWith('.h'))
    .map((f) => git('show', `${ref}:${f}`))
    .join('\n')

const enumBody = (text, name) => {
  const m = new RegExp(`enum class ${name}\\b[^{]*\\{([^}]*)\\}`).exec(text)
  if (!m) throw new Error(`no enum ${name}`)
  return m[1]
}
const members = (body) =>
  Object.fromEntries(
    [
      ...body
        .replace(/\/\/.*$/gm, '')
        .matchAll(/([A-Z][A-Z0-9_]*)\s*=\s*(\d+)/g),
    ].map((m) => [m[1], Number(m[2])]),
  )
const constant = (text, name) => {
  const m = new RegExp(`constexpr uint8_t ${name} = (\\d+);`).exec(text)
  if (!m) throw new Error(`no constant ${name}`)
  return Number(m[1])
}

// every CC the firmware names (`constexpr uint8_t *_CC`); a *_CC written any other way is refused, not skipped
const performance = (text) => {
  const found = Object.fromEntries(
    [...text.matchAll(/constexpr uint8_t ([A-Z][A-Z0-9_]*_CC) = (\d+);/g)].map(
      (m) => [m[1], Number(m[2])],
    ),
  )
  const named = new Set(
    [
      ...text.matchAll(
        /\b([A-Z][A-Z0-9_]*_CC)\s*=(?!=)|#define\s+([A-Z][A-Z0-9_]*_CC)\b/g,
      ),
    ].map((m) => m[1] ?? m[2]),
  )
  if (named.size !== Object.keys(found).length)
    throw new Error(
      `${named.size} *_CC definitions, ${Object.keys(found).length} read as constexpr uint8_t: ${[...named]}`,
    )
  return found
}

const read = (ref) => {
  const h = headers(ref)
  const params = enumBody(h, 'param_t')
  return {
    settingsChannel: constant(h, 'SETTINGS_CHANNEL'),
    paramCcOffset: constant(h, 'PARAM_CC_OFFSET'),
    settings: members(enumBody(h, 'settings_param_t')),
    commands: Object.fromEntries(
      Object.entries(members(enumBody(h, 'midi_cmd_t'))).filter(
        ([k]) => k !== 'MIN' && k !== 'MAX',
      ),
    ),
    params: Object.keys(members(params)),
    performance: performance(h),
  }
}

const tags = git('tag', '--list', 'v*')
  .split('\n')
  .filter((t) => /^v\d+\.\d+$/.test(t))
  .sort((a, b) => {
    const [x, y] = [a, b].map((t) => t.slice(1).split('.').map(Number))
    return x[0] - y[0] || x[1] - y[1]
  })
if (!tags.length) throw new Error(`${fw}: no vX.Y tags`)
const history = {
  // releases by CC: old enum names (a since-renamed setting) stay out of the repo
  releases: Object.fromEntries(
    tags.map((t) => {
      const { settings, commands, ...r } = read(t)
      return [
        t,
        {
          ...r,
          settingCcs: Object.values(settings),
          commandCcs: Object.values(commands),
        },
      ]
    }),
  ),
  main: read('HEAD'),
}
const text = `${JSON.stringify(history, null, 1)}\n`
if (flag === '--check') {
  if (readFileSync(OUT, 'utf8') !== text) {
    console.error('fw-protocol-history.json is stale: run without --check')
    process.exit(1)
  }
  console.log(`fw-protocol-history.json matches ${tags.length} releases + main`)
} else {
  writeFileSync(OUT, text)
  console.log(`wrote ${tags.length} releases + main`)
}
