// The changelog page has a section for every firmware the catalog ships, newest first, so a
// release without notes fails here; the flasher links to it at changelogUrl(version, lang).
import assert from 'node:assert/strict'
import { existsSync, readFileSync } from 'node:fs'
import { parseCatalog, versionKey } from '../src/flasher/firmwareCatalog.ts'
import { FW_VERSION_LATEST } from '../src/utils/firmwareVersion.gen.ts'
import { changelogUrl } from '../src/utils/lang.ts'
import { CHANGELOG_FILE } from '../src/utils/pages.ts'
import { VERSION } from '../src/utils/version.gen.ts'
import { packageVersion, parseChangelog } from './changelog.mjs'

const pub = (f) => new URL(`../public/${f}`, import.meta.url)
const page = pub(CHANGELOG_FILE.slice(1))
assert.ok(existsSync(page), `${CHANGELOG_FILE} is missing from public/`)
const html = readFileSync(page, 'utf8')
const catalog = parseCatalog(
  JSON.parse(readFileSync(pub('firmware/manifest.json'), 'utf8')),
)

const sections = parseChangelog(html).releases
const pkg = JSON.parse(
  readFileSync(new URL('../package.json', import.meta.url), 'utf8'),
)
assert.equal(
  pkg.version,
  packageVersion(VERSION),
  `package.json version must be ${packageVersion(VERSION)}, from the firmware's ${VERSION} (src/utils/version.gen.ts)`,
)
const ids = sections.map((s) => s.id)
for (const id of ids) versionKey(id)
const ordered = [...ids].sort((a, b) => versionKey(b) - versionKey(a))
assert.deepEqual(ids, ordered, 'version sections must run newest first')
assert.equal(new Set(ids).size, ids.length, `a version twice: ${ids}`)

for (const s of sections)
  assert.ok(
    s.heading.startsWith(`${s.id} `),
    `section ${s.id} heading must start with its version: ${s.heading}`,
  )

const toc = [
  ...(html.match(/<nav class="toc"[\s\S]*?<\/nav>/)?.[0] ?? '').matchAll(
    /href="#(v[^"]+)"/g,
  ),
].map((m) => m[1])
assert.deepEqual(toc, ids, 'the index lists every version section, in order')

let shas = 0
let betas = 0
for (const f of catalog.firmwares) {
  const s = sections.find((x) => x.id === f.version)
  assert.ok(
    s,
    `${f.label} is in public/firmware/manifest.json but ${CHANGELOG_FILE} has no <section id="${f.version}">`,
  )
  assert.equal(changelogUrl(f.version, 'en'), `${CHANGELOG_FILE}#${f.version}`)
  assert.equal(
    changelogUrl(f.version, 'es'),
    `${CHANGELOG_FILE.replace(/\.html$/, '.es.html')}#${f.version}`,
  )
  // a dev-<sha> build has no release commit; a beta release (dev, id <version>-<sha>) does
  if (f.dev && !f.id.startsWith(`${f.version}-`)) continue
  const sha = f.id.slice(f.version.length + 1)
  assert.ok(
    f.id.startsWith(`${f.version}-`) && sha,
    `release id ${f.id} is not <version>-<sha>`,
  )
  assert.ok(
    s.heading.includes(sha),
    `${f.version}'s heading names ${s.heading}, the catalog ships ${sha}`,
  )
  if (f.dev) {
    assert.ok(
      s.heading.includes('beta'),
      `${f.version} ships as a beta (dev) but its heading does not say beta: ${s.heading}`,
    )
    betas++
  }
  shas++
}
const newest = (fws) =>
  fws.map((f) => f.version).sort((a, b) => versionKey(b) - versionKey(a))[0]
assert.equal(
  ids[0],
  newest(catalog.firmwares),
  `the newest section is ${ids[0]}, the newest catalog firmware ${newest(catalog.firmwares)}`,
)
assert.equal(
  newest(catalog.firmwares.filter((f) => !f.dev)),
  FW_VERSION_LATEST,
  `the newest stable catalog entry must be FW_VERSION_LATEST ${FW_VERSION_LATEST}`,
)

console.log(
  `ok - changelog: package.json ${pkg.version}, ${ids.length} version sections, newest ${ids[0]}; all ${catalog.firmwares.length} catalog firmwares covered, ${shas} release commits match, ${betas} beta`,
)

// the bug link: the release notes open the editor's own form, the one Netlify detects in index.html
{
  const { BUG_FIELDS, BUG_FORM_NAME, BUG_HONEYPOT, BUG_LINK } = await import(
    '../src/utils/bugReport.ts'
  )
  assert.ok(
    html.includes(`href="${BUG_LINK}"`),
    `the release notes must link the bug report at ${BUG_LINK}`,
  )
  const index = readFileSync(new URL('../index.html', import.meta.url), 'utf8')
  const forms = [
    ...index.matchAll(/<form name="([^"]+)"([^>]*)>([\s\S]*?)<\/form>/g),
  ]
  const form = forms.find((f) => f[1] === BUG_FORM_NAME)
  assert.ok(
    form,
    `index.html has no static <form name="${BUG_FORM_NAME}"> for Netlify to detect`,
  )
  assert.match(
    form[2],
    /data-netlify="true"/,
    'the static bug form must carry data-netlify="true"',
  )
  assert.match(
    form[2],
    new RegExp(`netlify-honeypot="${BUG_HONEYPOT}"`),
    'the static bug form must name its honeypot',
  )
  const names = [...form[3].matchAll(/name="([^"]+)"/g)].map((m) => m[1]).sort()
  assert.deepEqual(
    names,
    [BUG_HONEYPOT, ...BUG_FIELDS].sort(),
    "index.html's static bug form and BUG_FIELDS must list the same fields: Netlify drops any field it did not detect",
  )
  console.log(
    `ok - bug link ${BUG_LINK} and the ${BUG_FIELDS.length}-field Netlify form agree`,
  )
}
