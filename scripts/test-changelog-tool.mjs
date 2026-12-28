// scripts/changelog.mjs: the parser refuses what it cannot read, the guard and the release cut.
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import {
  cpSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  writeFileSync,
} from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import {
  cutRelease,
  emptyUnreleased,
  guard,
  newEntries,
  PARTS,
  parseChangelog,
  unreleasedEntries,
} from './changelog.mjs'

const ROOT = new URL('../', import.meta.url).pathname
const page = readFileSync(join(ROOT, 'public/changelog-doc.html'), 'utf8')
const UNREL = /<section id="unreleased">[\s\S]*?<\/section>/
let checks = 0
const ok = (cond, msg) => {
  assert.ok(cond, msg)
  checks++
}
const throws = (fn, re, msg) => {
  assert.throws(fn, re, msg)
  checks++
}

const real = parseChangelog(page)
ok(real.releases.length > 0, 'the real page parses with its releases')
ok(
  real.releases.every((r) => Object.values(r.parts).some((l) => l.length)),
  'every release section has at least one entry',
)
const liReal =
  (page.match(/<li>/g) ?? []).length - (page.match(/<li><a href/g) ?? []).length
const liParsed =
  unreleasedEntries(real).length +
  real.releases.reduce((n, r) => n + Object.values(r.parts).flat().length, 0)
ok(
  liParsed === liReal,
  `every list item of the page parses: ${liParsed} of ${liReal}`,
)

// an empty «Unreleased» and two entries in it, built from the real page
const empty = page.replace(UNREL, emptyUnreleased())
const withLine = (html, part, text) =>
  html.replace(
    new RegExp(
      `(<section id="unreleased">[\\s\\S]*?<h3>${part}</h3>\\s*<ul class="prose">\\n)`,
    ),
    `$1    <li>${text}</li>\n`,
  )
const two = withLine(
  withLine(empty, 'Module', 'Una cosa nueva.'),
  'Manual',
  'Otra página.',
)
ok(
  unreleasedEntries(parseChangelog(empty)).length === 0,
  'an empty Unreleased reads as zero entries',
)
ok(
  unreleasedEntries(parseChangelog(two)).length === 2,
  'two lines read as two entries',
)

// unreadable pages fail; none reads as "no entries"
const broken = {
  'no Unreleased section': page.replace(UNREL, ''),
  'empty file': '',
  'Unreleased after a release': page
    .replace(UNREL, '')
    .replace('</main>', `${emptyUnreleased()}\n</main>`),
  'unknown subsection in a release': page.replace(
    '<h3>When updating</h3>',
    '<h3>When updatin</h3>',
  ),
  'unknown subsection': two.replace('<h3>Manual</h3>', '<h3>Manuel</h3>'),
  'a part missing from Unreleased': two.replace(
    /<h3>Editor<\/h3>\s*<ul class="prose">\s*<\/ul>/,
    '',
  ),
  'an h3 without its list': two.replace(
    '<h3>Editor</h3>\n  <ul class="prose">',
    '<h3>Editor</h3>\n  <p>',
  ),
  'an unclosed list item': two.replace(
    '<li>Una cosa nueva.</li>',
    '<li>Una cosa nueva.',
  ),
  'an unclosed section': two.replace('</section>', ''),
  'a release id not vX.Y': page.replace(
    '<section id="v2.8">',
    '<section id="v2.8b">',
  ),
  'no Unreleased title': two.replace(
    '<h2>Unreleased</h2>',
    '<h2>Upcoming</h2>',
  ),
}
for (const [what, html] of Object.entries(broken)) {
  assert.notEqual(html, page, `${what}: the fixture must differ from the page`)
  throws(() => parseChangelog(html), /changelog:/, `${what} must fail to parse`)
  throws(
    () => newEntries(page, html),
    /changelog:/,
    `${what} as head must fail the guard`,
  )
}

// the guard
const g = (repo, changed, head, noChangelog = false) =>
  guard({ repo, baseHtml: empty, headHtml: head, changed, noChangelog })
ok(
  g('fw', ['src/module_mod.cpp'], empty).error,
  'fw: src/ change without a line fails',
)
ok(
  !g('fw', ['src/module_mod.cpp'], two).error,
  'fw: src/ change with a line passes',
)
ok(
  !g('fw', ['src/module_mod.cpp'], empty, true).error,
  'fw: src/ change labelled no-changelog passes',
)
ok(
  !g('fw', ['test/test_mod.cpp', 'tools/release.py'], empty).error,
  'fw: tests and tools need no line',
)
ok(
  g('editor', ['public/manual-doc.html'], empty).error,
  'editor: manual change without a line fails',
)
ok(
  g('editor', ['src/App.tsx'], empty).error,
  'editor: src/ change without a line fails',
)
ok(
  !g('editor', ['scripts/test-x.mjs', 'README.md'], empty).error,
  'editor: scripts need no line',
)
ok(
  guard({
    repo: 'editor',
    baseHtml: two,
    headHtml: two,
    changed: ['src/App.tsx'],
  }).error,
  'a line already on the base is not a new line',
)
{
  const cutTwo = cutRelease(two, {
    version: 'v9.1',
    sha: 'abcdef1',
    date: '01/02/2027',
  })
  const release = (baseHtml) =>
    guard({
      repo: 'editor',
      baseHtml,
      headHtml: cutTwo,
      changed: ['src/App.tsx'],
    })
  ok(
    !release(empty).error,
    'a release that adds its lines straight into the section it cuts passes',
  )
  ok(release(two).error, "cutting the base's own lines adds none")
}
throws(() => g('hw', ['src/a'], two), /unknown repo/, 'an unknown repo fails')

// the release cut
const cut = cutRelease(two, {
  version: 'v9.1',
  sha: 'abcdef1',
  date: '01/02/2027',
  beta: true,
})
const after = parseChangelog(cut)
ok(after.releases[0].id === 'v9.1', 'the cut is the newest section')
ok(
  after.releases[0].heading ===
    'v9.1 <span class="silk">abcdef1 · 2027-02-01 · beta</span>',
  'heading names sha, date, beta',
)
ok(after.releases[0].parts.Module[0] === 'Una cosa nueva.', 'Module moved')
ok(after.releases[0].parts.Manual[0] === 'Otra página.', 'Manual moved')
ok(
  !('Editor' in after.releases[0].parts),
  'an empty part is left out of the release',
)
ok(unreleasedEntries(after).length === 0, 'Unreleased starts over empty')
ok(
  Object.keys(after.unreleased).join() === PARTS.join(),
  'Unreleased keeps its three parts',
)
ok(after.releases.length === real.releases.length + 1, 'no release lost')
ok(
  cut.includes(
    `<li><a href="#v9.1">v9.1 beta</a></li>\n    <li><a href="#${real.releases[0].id}">`,
  ),
  'the index lists the cut first',
)
const stable = cutRelease(two, {
  version: 'v9.1',
  sha: 'abcdef1',
  date: '01/02/2027',
  beta: false,
})
ok(
  !parseChangelog(stable).releases[0].heading.includes('beta'),
  'a stable cut does not say beta',
)
throws(
  () =>
    cutRelease(empty, { version: 'v9.1', sha: 'abcdef1', date: '01/02/2027' }),
  /is empty/,
  'an empty Unreleased refuses the cut',
)
throws(
  () =>
    cutRelease(two, { version: 'v2.8', sha: 'abcdef1', date: '01/02/2027' }),
  /already/,
  'a released version refuses the cut',
)
throws(
  () => cutRelease(two, { version: '9.1', sha: 'abcdef1', date: '01/02/2027' }),
  /vX\.Y/,
  'a bad version refuses',
)
throws(
  () => cutRelease(two, { version: 'v9.1', sha: 'xyz', date: '01/02/2027' }),
  /sha/,
  'a bad sha refuses',
)

// the CLI writes the page and package.json, and exits non-zero on an empty Unreleased
const dir = mkdtempSync(join(tmpdir(), 'changelog-'))
mkdirSync(join(dir, 'public'))
writeFileSync(join(dir, 'public/changelog-doc.html'), two)
cpSync(join(ROOT, 'package.json'), join(dir, 'package.json'))
const cli = (...a) =>
  spawnSync('node', [join(ROOT, 'scripts/changelog.mjs'), ...a], {
    encoding: 'utf8',
  })
let r = cli('release', dir, 'v9.1', 'abcdef1', '01/02/2027')
ok(r.status === 0, `release CLI: ${r.stderr}`)
ok(
  JSON.parse(readFileSync(join(dir, 'package.json'), 'utf8')).version ===
    '9.1.0',
  'package.json is X.Y.0',
)
ok(
  parseChangelog(readFileSync(join(dir, 'public/changelog-doc.html'), 'utf8'))
    .releases[0].id === 'v9.1',
  'page written',
)
r = cli('release', dir, 'v9.2', 'abcdef1', '01/02/2027')
ok(
  r.status === 1 && /is empty/.test(r.stderr),
  'release CLI refuses an empty Unreleased',
)
writeFileSync(join(dir, 'changed'), 'src/App.tsx\n')
r = cli(
  'guard',
  '--repo',
  'editor',
  '--base',
  join(dir, 'public/changelog-doc.html'),
  '--head',
  join(dir, 'public/changelog-doc.html'),
  '--changed',
  join(dir, 'changed'),
)
ok(r.status === 1, 'guard CLI fails a src/ change without a line')
r = cli(
  'guard',
  '--repo',
  'editor',
  '--base',
  join(dir, 'public/changelog-doc.html'),
  '--head',
  join(dir, 'public/changelog-doc.html'),
  '--changed',
  join(dir, 'changed'),
  '--no-changelog',
)
ok(r.status === 0, 'guard CLI passes it with --no-changelog')
writeFileSync(join(dir, 'garbage.html'), '<html></html>')
r = cli(
  'guard',
  '--repo',
  'editor',
  '--base',
  join(dir, 'garbage.html'),
  '--head',
  join(dir, 'garbage.html'),
  '--changed',
  join(dir, 'changed'),
  '--no-changelog',
)
ok(
  r.status === 1,
  'guard CLI fails an unreadable page even with --no-changelog',
)

console.log(
  `ok - changelog tool: ${checks} checks, ${Object.keys(broken).length} unreadable pages refused, ${liParsed} entries parsed`,
)
