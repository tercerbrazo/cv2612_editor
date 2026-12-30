// A link to a tutorial section opens with that section's heading at the top, not screens short of it.
import assert from 'node:assert/strict'
import {
  DOCS_PATH,
  LEGACY_DOCS_PATH,
  MANUAL_FILE,
} from '../src/use-hash-view.ts'
import { sleep, startBrowser, until } from './browser-harness.mjs'

const b = await startBrowser({
  port: Number(process.env.BROWSER_TEST_PORT) || 4616,
})
const { js, cdp } = b
// the labs, fonts and the load-time re-landing are done well within this
const SETTLE_MS = 3000
const TOLERANCE_PX = 4
const SCREENS = [
  { width: 1400, height: 900, deviceScaleFactor: 1 },
  { width: 1280, height: 700, deviceScaleFactor: 1.25 },
]

await cdp('Page.navigate', { url: `${b.origin}${MANUAL_FILE}` })
await until('the tutorial', () =>
  js(`document.readyState === 'complete' || null`),
)
const ids = await js(
  `[...document.querySelectorAll('section[id]')].map((s) => s.id)`,
)
assert.ok(ids.length >= 10, `fixture: the tutorial has ${ids.length} sections`)

const off = []
let checked = 0
for (const screen of SCREENS) {
  await cdp('Emulation.setDeviceMetricsOverride', { ...screen, mobile: false })
  const at = `${screen.width}x${screen.height}@${screen.deviceScaleFactor}`
  for (const id of ids) {
    // a fresh document each time: only a hash change would scroll within the loaded page
    await cdp('Page.navigate', {
      url: `${b.origin}${MANUAL_FILE}?${checked}#${id}`,
    })
    await until(`the tutorial at #${id}`, () =>
      js(
        `(location.hash === ${JSON.stringify(`#${id}`)} && document.readyState === 'complete') || null`,
      ),
    )
    await sleep(SETTLE_MS)
    const { top, margin, viewport, room } = await js(
      `(() => { const s = document.getElementById(${JSON.stringify(id)}); return { top: s.getBoundingClientRect().top, margin: parseFloat(getComputedStyle(s).scrollMarginTop) || 0, viewport: innerHeight, room: document.documentElement.scrollHeight - (s.getBoundingClientRect().top + scrollY) } })()`,
    )
    checked++
    // the last sections cannot scroll to the top of the screen
    if (room < viewport) continue
    if (Math.abs(top - margin) > TOLERANCE_PX)
      off.push(
        `${at} #${id}: heading at ${Math.round(top)} px, expected ${margin}${top > viewport ? ' (below the screen)' : ''}`,
      )
  }
}
await cdp('Emulation.clearDeviceMetricsOverride')
assert.deepEqual(
  off,
  [],
  `sections that land off their heading:\n${off.join('\n')}`,
)
// links shared before the rename: the section opens and the URL turns into the new one
for (const path of [LEGACY_DOCS_PATH, `${LEGACY_DOCS_PATH}/`]) {
  await cdp('Page.navigate', { url: `${b.origin}${path}#mod` })
  await until(`${path}#mod opening the docs at #mod`, () =>
    js(
      `(location.pathname + location.hash === ${JSON.stringify(`${DOCS_PATH}#mod`)} && document.querySelector('iframe.manual-frame')?.contentWindow.location.hash === '#mod') || null`,
    ),
  )
}
// a title here is drawn as a tooltip over the whole page
assert.deepEqual(
  await js(
    `(({ title, dataset, ariaLabel }) => [title, dataset.title ?? '', ariaLabel])(document.querySelector('iframe.manual-frame'))`,
  ),
  ['', '', 'Docs'],
  'the docs frame has a name but no tooltip',
)
assert.deepEqual(b.exceptions, [], `page errors: ${b.exceptions.join(' | ')}`)
console.log(
  `ok - ${checked} tutorial section links on ${SCREENS.length} screens land on their heading`,
)
await b.close()
process.exit(0)
