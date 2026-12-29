// The newest stable firmware is announced on opening the editor, once: Dismiss and Update both retire it.
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { SYSTEM_PATH } from '../src/use-hash-view.ts'
import { FW_VERSION_LATEST } from '../src/utils/firmwareVersion.gen.ts'
import { releaseNoticeText } from '../src/utils/releaseNotice.ts'
import { STORAGE_KEY } from '../src/utils/storage.ts'
import { startBrowser, until } from './browser-harness.mjs'

// the announced version, derived a second way: the newest catalog entry not marked beta
const catalog = JSON.parse(
  readFileSync('public/firmware/manifest.json', 'utf8'),
)
const key = (v) => v.slice(1).split('.').map(Number)
const newer = (a, b) => key(a)[0] - key(b)[0] || key(a)[1] - key(b)[1]
const stable = catalog.firmwares
  .filter((f) => !f.dev)
  .map((f) => f.version)
  .sort(newer)
  .at(-1)
assert.equal(
  FW_VERSION_LATEST,
  stable,
  `the notice names ${FW_VERSION_LATEST}, the catalog's newest stable is ${stable}`,
)

const b = await startBrowser({
  port: Number(process.env.BROWSER_TEST_PORT) || 4619,
})
const { js, cdp } = b
const notice = () =>
  js(
    `document.querySelector('.release-notice')?.firstChild?.textContent ?? null`,
  )
const load = async (path = '/') => {
  await cdp('Page.navigate', { url: `${b.origin}${path}` })
  await until(
    'the editor',
    () => js(`!!document.querySelector('nav.midi') || null`),
    30000,
  )
}
const click = (label) =>
  js(
    `[...document.querySelectorAll('.release-notice button')].find((x) => x.textContent === ${JSON.stringify(label)}).click()`,
  )

await load()
await until('the release notice on a first visit', () => notice())
assert.equal(await notice(), releaseNoticeText(FW_VERSION_LATEST))
await click('Dismiss')
await until(
  'the notice gone after Dismiss',
  async () => (await notice()) === null || null,
)
await load()
assert.equal(
  await notice(),
  null,
  'a dismissed release is announced again after a reload',
)

await js(
  `localStorage.setItem(${JSON.stringify(STORAGE_KEY.fwReleaseSeen)}, 'v2.3')`,
)
await load()
await until('the notice back for a browser told about an older release', () =>
  notice(),
)
await click('Update')
await until('Update opens the System page', () =>
  js(`location.pathname === ${JSON.stringify(SYSTEM_PATH)} || null`),
)
assert.equal(await notice(), null, 'the notice stays up after Update')
assert.equal(
  await js(
    `localStorage.getItem(${JSON.stringify(STORAGE_KEY.fwReleaseSeen)})`,
  ),
  FW_VERSION_LATEST,
  'Update does not record the release as announced',
)

assert.deepEqual(b.exceptions, [], `page errors: ${b.exceptions.join(' | ')}`)
console.log(
  `ok - ${FW_VERSION_LATEST} announced on opening, once; Dismiss and Update retire it, Update opens System`,
)
await b.close()
process.exit(0)
