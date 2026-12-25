// Every list whose rows show actions on hover: each hovered action is whole, inside its row,
// not cut by a scrolling ancestor nor painted over by a neighbour; first, middle and last rows.
import assert from 'node:assert/strict'
import { readdirSync, readFileSync } from 'node:fs'
import { TITLE } from '../src/section-actions.ts'
import { sleep, startBrowser, until } from './browser-harness.mjs'

// [list, its opener's title, its root, a title to click so it has rows enough]
const LISTS = [
  ['patch library', TITLE.patchLibrary, '#patch-library', TITLE.createPatch],
  ['instrument library', TITLE.browse, '#browser', null],
]
const SRC = new URL('../src/', import.meta.url)
const inSource = readdirSync(SRC, { recursive: true }).filter(
  (f) =>
    f.endsWith('.tsx') &&
    readFileSync(new URL(f, SRC), 'utf8').includes('className="row-actions"'),
)
assert.equal(
  inSource.length,
  LISTS.length,
  `row-actions rendered in ${inSource.join(', ')}: each list needs a LISTS entry here`,
)
const VIEWPORTS = [
  [1400, 900],
  [1024, 640],
]
const MORE_PATCHES = 9

const b = await startBrowser({
  port: Number(process.env.BROWSER_TEST_PORT) || 4623,
})
const { js, cdp } = b
await cdp('Page.addScriptToEvaluateOnNewDocument', {
  source:
    "let n = 0; window.prompt = () => 'Clip check patch ' + ++n; window.confirm = () => false",
})
const unhover = async () => {
  await cdp('Input.dispatchMouseEvent', { type: 'mouseMoved', x: 1, y: 1 })
  await sleep(100)
}
const ROWS = (root) =>
  `document.querySelectorAll('${root} nav.instrument-entry')`

// clipped px per side by any clipping ancestor, and edge points another element paints over
const MEASURE = (root, i) => `(() => {
  const row = ${ROWS(root)}[${i}], rr = row.getBoundingClientRect()
  return [...row.querySelectorAll('.row-actions button')].map((btn) => {
    const r = btn.getBoundingClientRect(), cut = []
    // the backdrop that hides the name's end spans each action
    const o = btn.closest('.row-actions').getBoundingClientRect()
    if (r.top < o.top - 0.5 || r.bottom > o.bottom + 0.5) cut.push('outside the actions backdrop')
    if (getComputedStyle(btn).visibility !== 'visible') cut.push('hidden')
    if (r.top < rr.top - 0.5 || r.bottom > rr.bottom + 0.5 || r.left < rr.left - 0.5 || r.right > rr.right + 0.5)
      cut.push('outside its row by ' + [rr.top - r.top, r.bottom - rr.bottom].map((v) => Math.max(0, v).toFixed(1)).join('/') + ' px top/bottom')
    for (let el = btn.parentElement; el; el = el.parentElement) {
      const cs = getComputedStyle(el)
      if (cs.overflowX === 'visible' && cs.overflowY === 'visible') continue
      const c = el.getBoundingClientRect()
      const px = [c.top - r.top, r.bottom - c.bottom, c.left - r.left, r.right - c.right].map((v) => Math.max(0, v))
      if (px.some((v) => v > 0.5)) cut.push((el.id || el.className) + ' clips ' + px.map((v) => v.toFixed(1)).join('/') + ' px t/b/l/r')
    }
    for (const [x, y] of [[r.left + 2, r.top + 1], [(r.left + r.right) / 2, r.top + 1], [r.right - 2, r.top + 1],
                          [r.left + 2, r.bottom - 1], [(r.left + r.right) / 2, r.bottom - 1], [r.right - 2, r.bottom - 1]]) {
      const e = document.elementFromPoint(x, y)
      if (!e || !btn.contains(e)) cut.push('covered at ' + Math.round(x) + ',' + Math.round(y) + ' by ' + (e ? e.tagName + '.' + (e.className.baseVal ?? e.className) : 'nothing'))
    }
    return { title: btn.title, cut }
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
  for (const [name, opener, root, create] of LISTS) {
    await unhover()
    await js(`document.querySelector('button[title="${opener}"]').click()`)
    await until(`the ${name}`, () => js(`${ROWS(root)}.length || null`))
    if (create)
      for (let k = 0; k < MORE_PATCHES; k++) {
        const before = await js(`${ROWS(root)}.length`)
        await js(`document.querySelector('button[title="${create}"]').click()`)
        await until(`a new row in the ${name}`, () =>
          js(`${ROWS(root)}.length > ${before} || null`),
        )
      }
    const n = await js(`${ROWS(root)}.length`)
    const withActions = await js(
      `[...${ROWS(root)}].filter((r) => r.querySelector('.row-actions button')).length`,
    )
    assert.equal(withActions, n, `${name}: every row carries its actions`)
    // more rows than columns: a middle row has neighbours above and below
    assert.ok(n > 8, `${name}: ${n} rows, too few to reach a middle row`)
    for (const i of [0, Math.floor(n / 2), n - 1]) {
      await unhover()
      const p = await js(
        `(() => { const row = ${ROWS(root)}[${i}]; row.scrollIntoView({ block: 'nearest' }); const r = row.querySelector('a').getBoundingClientRect(); return { x: r.left + 4, y: r.top + r.height / 2 } })()`,
      )
      await cdp('Input.dispatchMouseEvent', { type: 'mouseMoved', ...p })
      await sleep(120)
      const btns = await js(MEASURE(root, i))
      assert.ok(btns.length > 0, `${name}: row ${i} has no action buttons`)
      checked += btns.length
      for (const { title, cut } of btns)
        for (const c of cut)
          failures.push(`${w}x${h} ${name} row ${i}/${n} "${title}": ${c}`)
    }
    await unhover()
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
  `ok - row actions: ${LISTS.length} lists, ${VIEWPORTS.length} viewports, ${checked} hovered actions whole`,
)
await b.close()
process.exit(0)
