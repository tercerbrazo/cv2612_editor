// Every editor control the tutorial names (data-ctl="area:key") exists in the rendered editor, in
// that bar or panel, with the icon the tutorial draws or the label it prints.
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { ICON_PATH } from '../src/icon-paths.js'
import { TITLE } from '../src/section-actions.ts'
import { DOCS_PATH, MANUAL_FILE } from '../src/use-hash-view.ts'
import { docFile, LANGS } from '../src/utils/lang.ts'
import { startBrowser, until } from './browser-harness.mjs'

const b = await startBrowser({
  port: Number(process.env.BROWSER_TEST_PORT) || 4622,
})
const { js, cdp } = b

// each language's page, rendered; the Spanish one must name the same controls the same way
const rendered = {}
let inText
for (const lang of LANGS) {
  const file = docFile(MANUAL_FILE, lang)
  const html = readFileSync(
    new URL(`../public${file}`, import.meta.url),
    'utf8',
  )
  // the second count: the attribute read as text, not through the DOM
  inText = (html.match(/\sdata-ctl="/g) ?? []).length
  assert.ok(inText > 0, `${file} marks no editor control (data-ctl)`)
  await cdp('Page.navigate', { url: `${b.origin}${file}` })
  await until(`the ${lang} tutorial`, () =>
    js(
      `(document.readyState === 'complete' && document.documentElement.lang === ${JSON.stringify(lang)}) || null`,
    ),
  )
  rendered[lang] = await js(
    `[...document.querySelectorAll('[data-ctl]')].map((e) => ({ ctl: e.dataset.ctl, icon: e.dataset.icon ?? null, drawn: e.querySelector('svg path')?.getAttribute('d') ?? null, text: e.dataset.icon ? null : e.textContent.trim() }))`,
  )
  assert.equal(
    rendered[lang].length,
    inText,
    `${inText} data-ctl attributes in ${file} but ${rendered[lang].length} in the rendered page`,
  )
}
assert.deepEqual(
  rendered.es,
  rendered.en,
  'the Spanish tutorial names other controls than the English one',
)
const refs = rendered.en

// a real mouse on every knob of the labs (the dial's is aria-hidden: no range on it): up and down turn it, a press or a sideways drag does not
const KNOBS = `[...document.querySelectorAll('svg[role="slider"], #dial .knob')]`
const knobs = await js(`${KNOBS}.map((k) => k.id || k.closest('[id]').id)`)
assert.ok(knobs.length >= 10, `only ${knobs.length} knobs found: ${knobs}`)
const mouse = (type, x, y) =>
  cdp('Input.dispatchMouseEvent', {
    type,
    x,
    y,
    button: 'left',
    buttons: type === 'mouseReleased' ? 0 : 1,
    clickCount: 1,
  })
for (const [i, name] of knobs.entries()) {
  const el = `${KNOBS}[${i}]`
  const { x, y, min, max } = await js(
    `(() => { const k = ${el}; k.scrollIntoView({ block: 'center', behavior: 'instant' }); const r = k.getBoundingClientRect(); return { x: r.left + r.width * 0.62, y: r.top + r.height / 2, min: +(k.getAttribute('aria-valuemin') ?? -128), max: +(k.getAttribute('aria-valuemax') ?? 127) } })()`,
  )
  const at = () => js(`+${el}.getAttribute('aria-valuenow')`)
  const start = await at()
  await mouse('mousePressed', x, y)
  assert.equal(await at(), start, `${name}: a press moved it`)
  await mouse('mouseMoved', x + 40, y)
  assert.equal(await at(), start, `${name}: a sideways drag moved it`)
  await mouse('mouseMoved', x, y - 300)
  assert.equal(await at(), max, `${name}: 300 px up must reach its end`)
  await mouse('mouseMoved', x, y - 280)
  const back = await at()
  assert.ok(back < max, `${name}: turning back from the end did nothing`)
  await mouse('mouseMoved', x, y + 20)
  assert.equal(await at(), min, `${name}: 300 px down must reach its start`)
  await mouse('mouseReleased', x, y + 20)
  await mouse('mouseMoved', x, y - 50)
  assert.equal(await at(), min, `${name}: it turns after the release`)
}
console.log(
  `ok - ${knobs.length} lab knobs turn by dragging up and down: ${knobs.join(', ')}`,
)

// inside the editor every link within the page carries the docs' address, and a click stays in the page
await cdp('Page.navigate', { url: `${b.origin}${DOCS_PATH}` })
const FRAME = `document.querySelector('iframe.manual-frame')`
await until('the docs inside the editor, links rewritten', () =>
  js(
    `${FRAME}?.contentDocument.querySelector('nav.toc a[href="${DOCS_PATH}#chip"]') ? true : null`,
  ),
)
assert.deepEqual(
  await js(
    `[...${FRAME}.contentDocument.querySelectorAll('a[href]')].map((a) => a.getAttribute('href')).filter((h) => h.startsWith('#'))`,
  ),
  [],
  "links that show the embedded file's name",
)
await js(`window.__stayed = true`)
for (const id of ['chip', 'config']) {
  await js(
    `${FRAME}.contentDocument.querySelector('nav.toc a[href="${DOCS_PATH}#${id}"]').click()`,
  )
  await until(`the side panel's link to #${id}`, () =>
    js(
      `(window.__stayed && location.pathname + location.hash === '${DOCS_PATH}#${id}' && ${FRAME}.contentWindow.location.hash === '#${id}' && Math.abs(${FRAME}.contentDocument.getElementById('${id}').getBoundingClientRect().top) < 200) || null`,
    ),
  )
}
console.log("ok - the docs' links read /docs and move within the page")

const openLibrary = (opener, kits) =>
  `(() => { document.querySelector('[role=dialog] button[title="Close"]')?.click(); document.querySelector('button[title=${JSON.stringify(opener)}]').click(); ${kits ? `[...document.querySelectorAll('.browser-tabs a')].find((a) => a.textContent === 'Kits').click();` : ''} return true })()`
const AREAS = {
  'patch-bar': {
    root: `document.querySelector('select[aria-label="patch"]')?.closest('nav')`,
  },
  'instrument-bar': {
    root: `document.querySelector('select[aria-label="instrument"]')?.closest('nav')`,
  },
  'patch-library': {
    open: openLibrary(TITLE.patchLibrary),
    root: `document.querySelector('#patch-library')`,
  },
  'patch-kits': {
    open: openLibrary(TITLE.patchLibrary, true),
    root: `document.querySelector('#patch-library [data-ui="patch-kits"]')`,
  },
  'instrument-library': {
    open: openLibrary(TITLE.browse),
    root: `document.querySelector('#browser')`,
  },
  'instrument-kits': {
    open: openLibrary(TITLE.browse, true),
    root: `document.querySelector('#browser [data-ui="kits"]')?.closest('#browser')`,
  },
}
// a TITLE key finds its button by tooltip; any other key is an aria-label or a button's own text
const findIn = (root, keys) =>
  `(() => { const r = ${root}; const titles = ${JSON.stringify(Object.fromEntries(keys.map((k) => [k, typeof TITLE[k] === 'string' ? TITLE[k] : null])))}; return Object.entries(titles).flatMap(([k, t]) => [...r.querySelectorAll('button, input, a')].filter((e) => t !== null ? e.title === t : e.getAttribute('aria-label') === k || (!e.hasAttribute('aria-label') && e.textContent.trim() === k))).map((e) => ({ d: e.querySelector('svg path')?.getAttribute('d') ?? null, text: e.textContent.trim() || e.placeholder || '' })) })()`

await cdp('Page.addScriptToEvaluateOnNewDocument', {
  source: 'window.confirm = () => false; window.prompt = (_, d) => d',
})
await cdp('Page.navigate', { url: `${b.origin}/` })
await until(
  'the editor',
  () =>
    js(
      `!!document.querySelector('button[title="${TITLE.browse}"]') && !document.querySelector('.tab-notice')`,
    ),
  30000,
)

const failures = []
const byArea = Object.groupBy(refs, (r) => r.ctl.split(':')[0])
for (const area of Object.keys(byArea))
  if (!(area in AREAS))
    failures.push(`${area}: no such area (${Object.keys(AREAS).join(', ')})`)
let checked = 0
for (const [area, { open, root }] of Object.entries(AREAS)) {
  if (!byArea[area]) continue
  if (open) await js(open)
  await until(`the ${area}`, () => js(`!!(${root}) || null`))
  for (const { ctl, icon, drawn, text } of byArea[area]) {
    checked++
    const els = await js(findIn(root, ctl.slice(area.length + 1).split('|')))
    if (!els.length) {
      failures.push(`${ctl}: no such control in the ${area}`)
      continue
    }
    if (icon !== null) {
      if (drawn !== ICON_PATH[icon])
        failures.push(`${ctl}: the tutorial draws no "${icon}" icon`)
      if (!els.some((e) => e.d === ICON_PATH[icon]))
        failures.push(
          `${ctl}: the editor's control has another icon than "${icon}"`,
        )
    } else if (!els.some((e) => e.text === text))
      failures.push(
        `${ctl}: the tutorial says "${text}", the editor ${els.map((e) => `"${e.text}"`).join(', ')}`,
      )
  }
}
assert.deepEqual(
  failures,
  [],
  `tutorial references that miss the editor:\n${failures.join('\n')}`,
)
assert.equal(checked, inText, `${checked} of ${inText} references checked`)
assert.deepEqual(b.exceptions, [], `page errors: ${b.exceptions.join(' | ')}`)
console.log(
  `ok - ${checked} tutorial control references (${inText} counted in the HTML, the same in ${LANGS.join(' and ')}) found in ${Object.keys(byArea).length} bars and panels, with the same icon or label`,
)
await b.close()
process.exit(0)
