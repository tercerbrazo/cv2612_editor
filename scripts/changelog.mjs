// The one reader and writer of the changelog page (CHANGELOG_FILE). The release (cv2612_fw tools/release.py),
// both repos' changelog guards and test-changelog.mjs go through it.
//   node scripts/changelog.mjs entries <changelog>
//   node scripts/changelog.mjs guard --repo fw|editor --base <changelog> --head <changelog> --changed <paths file> [--no-changelog]
//   node scripts/changelog.mjs check-release <editor dir> <vX.Y>   exit 1 if release would refuse
//   node scripts/changelog.mjs release <editor dir> <vX.Y> <sha7> <dd/mm/yyyy> [--beta]   (written as yyyy-mm-dd)
import { readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { CHANGELOG_FILE } from '../src/utils/pages.ts'

export const UNRELEASED_ID = 'unreleased'
export const UNRELEASED_TITLE = 'Unreleased'
// what a pull request adds its line under, in page order
export const PARTS = ['Module', 'Editor', 'Manual']
// written by hand at release time only
export const RELEASE_ONLY_PARTS = ['When updating']
const ALL_PARTS = [...PARTS, ...RELEASE_ONLY_PARTS]

// paths whose change a user can notice, per repo: a pull request touching one needs a line
export const USER_FACING = {
  fw: [/^src\//],
  editor: [/^src\//, /^public\/manual-doc\.html$/],
}
export const NO_CHANGELOG_LABEL = 'no-changelog'

const SECTION = /<section id="([^"]+)">([\s\S]*?)<\/section>/g
const PART = /<h3>([^<]*)<\/h3>\s*<ul class="prose">([\s\S]*?)<\/ul>/g
const ITEM = /<li>([\s\S]*?)<\/li>/g
const VERSION_ID = /^v\d+\.\d+$/

const fail = (why) => {
  throw new Error(`changelog: ${why}`)
}

const count = (text, re) => (text.match(re) ?? []).length

function parseParts(id, body) {
  const parts = {}
  for (const [, name, list] of body.matchAll(PART)) {
    if (!ALL_PARTS.includes(name))
      fail(`${id}: unknown subsection <h3>${name}</h3>`)
    if (name in parts) fail(`${id}: <h3>${name}</h3> twice`)
    parts[name] = [...list.matchAll(ITEM)].map((m) => m[1].trim())
    if (parts[name].length !== count(list, /<li[\s>]/g))
      fail(`${id}: ${name} has list items that do not parse as <li>…</li>`)
  }
  if (Object.keys(parts).length !== count(body, /<h3[\s>]/g))
    fail(`${id}: an <h3> without its <ul class="prose"> right after it`)
  return parts
}

// Throws on anything it cannot read: an unreadable page must fail, never read as "no entries".
export function parseChangelog(html) {
  const sections = [...html.matchAll(SECTION)]
  const opened = count(html, /<section id="/g)
  if (count(html, /<section[\s>]/g) !== count(html, /<\/section>/g))
    fail('a <section> without its </section>')
  if (sections.length !== opened)
    fail(`${opened} sections open but ${sections.length} parse`)
  if (sections[0]?.[1] !== UNRELEASED_ID)
    fail(
      `the first section must be <section id="${UNRELEASED_ID}">, found ${sections[0]?.[1]}`,
    )
  const [, , ubody] = sections[0]
  if (!ubody.includes(`<h2>${UNRELEASED_TITLE}</h2>`))
    fail(`${UNRELEASED_ID} has no <h2>${UNRELEASED_TITLE}</h2>`)
  const unreleased = parseParts(UNRELEASED_ID, ubody)
  if (Object.keys(unreleased).join() !== PARTS.join())
    fail(
      `${UNRELEASED_ID} must hold exactly ${PARTS.join(', ')} in that order, has ${Object.keys(unreleased)}`,
    )
  const releases = sections.slice(1).map(([, id, body]) => {
    if (!VERSION_ID.test(id)) fail(`section id ${id} is not vX.Y`)
    const heading = body.match(/<h2>([\s\S]*?)<\/h2>/)?.[1]
    if (!heading) fail(`${id} has no <h2>`)
    return { id, heading, parts: parseParts(id, body) }
  })
  return { unreleased, releases }
}

export const unreleasedEntries = (doc) =>
  PARTS.flatMap((p) => doc.unreleased[p].map((e) => `${p}: ${e}`))

// a release pull request moves the lines into the section it cuts: a section the base lacks counts too
export function newEntries(baseHtml, headHtml) {
  const base = parseChangelog(baseHtml)
  const head = parseChangelog(headHtml)
  const released = new Set(base.releases.map((r) => r.id))
  const before = new Set(unreleasedEntries(base))
  const cut = head.releases
    .filter((r) => !released.has(r.id))
    .flatMap((r) =>
      Object.entries(r.parts).flatMap(([p, es]) => es.map((e) => `${p}: ${e}`)),
    )
  return [...unreleasedEntries(head), ...cut].filter((e) => !before.has(e))
}

// error: null when the change needs no line or has one, else why it fails
export function guard({ repo, baseHtml, headHtml, changed, noChangelog }) {
  const rules = USER_FACING[repo] ?? fail(`unknown repo ${repo}`)
  const facing = changed.filter((p) => rules.some((r) => r.test(p)))
  const added = newEntries(baseHtml, headHtml)
  if (!facing.length || added.length || noChangelog)
    return { facing, added, error: null }
  return {
    facing,
    added,
    error:
      `${facing.length} user-facing file(s) changed (${facing.slice(0, 5).join(', ')}) but no line was added under ` +
      `"${UNRELEASED_TITLE}" (or in the release it cuts) in public${CHANGELOG_FILE}; add one, or label the pull request ${NO_CHANGELOG_LABEL}`,
  }
}

const releaseSection = (version, sha, date, beta, unreleased) =>
  `<section id="${version}">\n  <h2>${version} <span class="silk">${sha} · ${date}${beta ? ' · beta' : ''}</span></h2>\n` +
  PARTS.filter((p) => unreleased[p].length)
    .map(
      (p) =>
        `  <h3>${p}</h3>\n  <ul class="prose">\n${unreleased[p].map((e) => `    <li>${e}</li>\n`).join('')}  </ul>\n`,
    )
    .join('') +
  '</section>'

export const emptyUnreleased = () =>
  `<section id="${UNRELEASED_ID}">\n  <h2>${UNRELEASED_TITLE}</h2>\n` +
  PARTS.map((p) => `  <h3>${p}</h3>\n  <ul class="prose">\n  </ul>\n`).join(
    '',
  ) +
  '</section>'

// «Unreleased» becomes the section of `version`, newest first, and starts over empty
export function cutRelease(html, { version, sha, date, beta }) {
  if (!VERSION_ID.test(version)) fail(`${version} is not vX.Y`)
  if (!/^[0-9a-f]{7}$/.test(sha)) fail(`${sha} is not a 7-digit sha`)
  const dmy = /^(\d\d)\/(\d\d)\/(\d{4})$/.exec(date)
  if (!dmy) fail(`${date} is not dd/mm/yyyy`)
  const doc = parseChangelog(html)
  if (doc.releases.some((r) => r.id === version))
    fail(`${version} already has a section`)
  if (!unreleasedEntries(doc).length)
    fail(`"${UNRELEASED_TITLE}" is empty: nothing to release as ${version}`)
  const unreleased = html.match(
    new RegExp(`<section id="${UNRELEASED_ID}">[\\s\\S]*?</section>`),
  )[0]
  const fresh = emptyUnreleased()
  let out = html.replace(
    unreleased,
    `${fresh}\n\n${releaseSection(version, sha, `${dmy[3]}-${dmy[2]}-${dmy[1]}`, beta, doc.unreleased)}`,
  )
  const tocFirst = /(<nav class="toc"[\s\S]*?<ol>\n)(\s*)/
  if (!tocFirst.test(out)) fail('no <nav class="toc"> with an <ol>')
  out = out.replace(
    tocFirst,
    (_, head, indent) =>
      `${head}${indent}<li><a href="#${version}">${version}${beta ? ' beta' : ''}</a></li>\n${indent}`,
  )
  const again = parseChangelog(out)
  if (again.releases[0]?.id !== version || unreleasedEntries(again).length)
    fail(
      `the cut did not land: newest ${again.releases[0]?.id}, ${unreleasedEntries(again).length} left unreleased`,
    )
  return out
}

export const packageVersion = (version) => `${version.slice(1)}.0`

function main([cmd, ...args]) {
  const flag = (name) => {
    const i = args.indexOf(name)
    if (i < 0 || i + 1 >= args.length) fail(`${cmd}: missing ${name}`)
    return args[i + 1]
  }
  if (cmd === 'entries') {
    const doc = parseChangelog(readFileSync(args[0], 'utf8'))
    const e = unreleasedEntries(doc)
    console.log(
      `${args[0]}: ${e.length} unreleased, ${doc.releases.length} releases, newest ${doc.releases[0]?.id}`,
    )
    for (const x of e) console.log(`  ${x}`)
  } else if (cmd === 'guard') {
    const changed = readFileSync(flag('--changed'), 'utf8')
      .split('\n')
      .filter(Boolean)
    const r = guard({
      repo: flag('--repo'),
      baseHtml: readFileSync(flag('--base'), 'utf8'),
      headHtml: readFileSync(flag('--head'), 'utf8'),
      changed,
      noChangelog: args.includes('--no-changelog'),
    })
    if (r.error) {
      console.error(`changelog guard: ${r.error}`)
      process.exit(1)
    }
    console.log(
      `changelog guard: ${changed.length} changed, ${r.facing.length} user-facing, ${r.added.length} new line(s)` +
        (r.facing.length && !r.added.length ? ` (${NO_CHANGELOG_LABEL})` : ''),
    )
  } else if (cmd === 'check-release') {
    const [dir, version] = args
    cutRelease(readFileSync(join(dir, 'public', CHANGELOG_FILE), 'utf8'), {
      version,
      sha: '0000000',
      date: '01/01/2000',
    })
    console.log(`changelog: ${version} can be cut`)
  } else if (cmd === 'release') {
    const [dir, version, sha, date] = args
    const page = join(dir, 'public', CHANGELOG_FILE)
    const pkgPath = join(dir, 'package.json')
    const html = cutRelease(readFileSync(page, 'utf8'), {
      version,
      sha,
      date,
      beta: args.includes('--beta'),
    })
    const pkg = readFileSync(pkgPath, 'utf8')
    const re = /^(\s*"version":\s*")[^"]*(")/m
    if (!re.test(pkg)) fail(`${pkgPath} has no "version"`)
    writeFileSync(page, html)
    writeFileSync(pkgPath, pkg.replace(re, `$1${packageVersion(version)}$2`))
    console.log(
      `changelog: "${UNRELEASED_TITLE}" is now ${version}; package.json ${packageVersion(version)}`,
    )
  } else {
    fail(`usage: entries | guard | check-release | release (got ${cmd})`)
  }
}

if (
  process.argv[1] &&
  import.meta.url === pathToFileURL(process.argv[1]).href
) {
  try {
    main(process.argv.slice(2))
  } catch (e) {
    console.error(e.message)
    process.exit(1)
  }
}
