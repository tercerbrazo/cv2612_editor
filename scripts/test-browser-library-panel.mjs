// The libraries' side panel: every button, in every tab that has one, is whole and uncovered, at once
// in a window as short as 640 px: the panel does not scroll. The piano is a strip at its foot.
import assert from 'node:assert/strict'
import { TITLE } from '../src/section-actions.ts'
import { sleep, startBrowser, TYPE_NAME, until } from './browser-harness.mjs'

// [list, its opener's title, its root, its tab, the buttons it has at least]
const PANELS = [
  ['instruments', TITLE.browse, '#browser', 'instruments', 24],
  ['kits', TITLE.browse, '#browser', 'kits', 3],
  ['patches', TITLE.patchLibrary, '#patch-library', 'patches', 9],
  ['patch kits', TITLE.patchLibrary, '#patch-library', 'kits', 2],
]
const VIEWPORTS = [
  [1400, 900],
  [1024, 640],
]

const b = await startBrowser({
  port: Number(process.env.BROWSER_TEST_PORT) || 4623,
})
const { js, cdp } = b

// what is wrong with each button
const MEASURE = (root) => `(() => {
  const panel = document.querySelector('${root} .library-panel')
  return [...panel.querySelectorAll('button')].map((btn) => {
    const r = btn.getBoundingClientRect(), p = panel.getBoundingClientRect(), cut = []
    if (r.left < p.left || r.right > p.right + 0.5 || r.right > innerWidth) cut.push('wider than the panel')
    if (btn.scrollWidth > btn.clientWidth) cut.push('its text is cut')
    for (const [x, y] of [[r.left + 2, r.top + 2], [r.right - 2, r.top + 2], [r.left + 2, r.bottom - 2], [r.right - 2, r.bottom - 2]]) {
      const e = document.elementFromPoint(x, y)
      if (!e || !btn.contains(e)) cut.push('covered at ' + Math.round(x) + ',' + Math.round(y) + ' by ' + (e ? e.tagName + '.' + (e.className.baseVal ?? e.className) : 'nothing'))
    }
    return { name: btn.getAttribute('aria-label') ?? btn.textContent, cut }
  })
})()`

const failures = []
let checked = 0
for (const [w, h] of VIEWPORTS) {
  await cdp('Emulation.setDeviceMetricsOverride', {
    width: w,
    height: h,
    deviceScaleFactor: 1,
    mobile: false,
  })
  await cdp('Page.navigate', { url: `${b.origin}/` })
  await until(
    'the editor',
    () =>
      js(
        `(!!document.querySelector('button[title="${TITLE.browse}"]') && !document.querySelector('.tab-notice')) || null`,
      ),
    30000,
  )
  // the tallest panel: the edited note, and USER among the categories
  await js(
    `(() => { window.prompt = () => 'Mine'; const r = document.querySelector('.channel .operator input[type=range]'); Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(r, ${w === VIEWPORTS[0][0] ? 5 : 4}); r.dispatchEvent(new Event('input', { bubbles: true })) })()`,
  )
  await until('Save as enabled', () =>
    js(
      `!document.querySelector('section.instrument button[aria-label="save as…"]').disabled || null`,
    ),
  )
  await js(
    `document.querySelector('section.instrument button[aria-label="save as…"]').click()`,
  )
  await until('the name field', () => js(TYPE_NAME))
  await js(
    `(() => { const r = document.querySelector('.channel .operator input[type=range]'); Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(r, +r.value === 7 ? 8 : 7); r.dispatchEvent(new Event('input', { bubbles: true })) })()`,
  )
  for (const [name, opener, root, tab, least] of PANELS) {
    await js(`document.querySelector('button[title="${opener}"]').click()`)
    await until(`the ${name}`, () =>
      js(`!!document.querySelector('${root}') || null`),
    )
    await js(
      `document.querySelector('${root} .browser-tabs a[data-tab="${tab}"]').click()`,
    )
    await sleep(100)
    assert.equal(
      await js(
        `document.querySelectorAll('${root} nav.instrument-entry.picked').length`,
      ),
      1,
      `${name}: one row is picked on opening`,
    )
    assert.equal(
      await js(
        `document.querySelectorAll('${root} nav.instrument-entry button').length`,
      ),
      0,
      `${name}: no buttons on the rows`,
    )
    if (name === 'instruments')
      assert.deepEqual(
        await js(
          `[!!document.querySelector('.edited-note'), !!document.querySelector('[data-category=USER]')]`,
        ),
        [true, true],
        'fixture: an edited sound of the user',
      )
    const [full, room] = await js(
      `(() => { const p = document.querySelector('${root} .library-panel'); return [p.scrollHeight, p.clientHeight] })()`,
    )
    if (full > room)
      failures.push(
        `${w}x${h} ${name}: the panel scrolls, ${full} px in ${room}`,
      )
    const piano = await js(
      `(() => { const p = document.querySelector('${root} .piano'); return p && { keys: p.querySelector('.piano-keys').offsetHeight, gap: Math.round(p.parentElement.getBoundingClientRect().bottom - p.getBoundingClientRect().bottom) } })()`,
    )
    if (name === 'instruments')
      assert.deepEqual(
        piano,
        { keys: 48, gap: 0 },
        `${w}x${h}: a low piano at the foot of the panel`,
      )
    const btns = await js(MEASURE(root))
    assert.ok(btns.length >= least, `${name}: only ${btns.length} buttons`)
    checked += btns.length
    for (const { name: button, cut } of btns)
      for (const c of cut) failures.push(`${w}x${h} ${name} "${button}": ${c}`)
    await js(
      `document.querySelector('${root}').closest('[role=dialog]').querySelector('button[title="Close"]').click()`,
    )
    await until(`the ${name} closed`, () =>
      js(`!document.querySelector('${root}') || null`),
    )
  }
}

assert.deepEqual(failures, [], failures.join('\n'))
assert.deepEqual(b.exceptions, [], `page errors: ${b.exceptions.join(' | ')}`)
console.log(
  `ok - library panel: ${PANELS.length} panels, ${VIEWPORTS.length} viewports, ${checked} buttons whole`,
)
await b.close()
process.exit(0)
