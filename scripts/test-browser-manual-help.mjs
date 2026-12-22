// Every section title on every page carries its help link, and each one opens the Tutorial tab on its part.
import assert from 'node:assert/strict'
import { MANUAL_HELP } from '../src/manual-help.ts'
import { ADMIN_HASH, MANUAL_PATH } from '../src/use-hash-view.ts'
import { sleep, startBrowser, until } from './browser-harness.mjs'

const b = await startBrowser({
  port: Number(process.env.BROWSER_TEST_PORT) || 4624,
})
const { js, cdp } = b
const SETTLE_MS = 3000
const TOLERANCE_PX = 4
// the icon sits on the title's middle and fills its link box, whatever the container
const CENTRE_PX = 2

// section titles, found by the page's structure rather than by the help markers
const PAGES = [
  {
    tab: 'Editor',
    titles: [
      'nav.midi .field > .caption',
      'nav.section-bar > span:first-child',
      'h4.subhead',
    ],
  },
  {
    tab: 'System',
    titles: ['.system-midi > .label', 'details.flasher > summary'],
  },
  { tab: 'Monitor', titles: ['nav.monitor-bar'] },
]

const openTab = async (tab) => {
  await js(
    `[...document.querySelectorAll('nav.view-tabs a')].find((a) => a.textContent === ${JSON.stringify(tab)}).click()`,
  )
  await sleep(300)
}

await cdp('Page.navigate', { url: `${b.origin}/${ADMIN_HASH}` })
await until('the editor', () =>
  js(`document.querySelector('nav.midi') !== null || null`),
)
// the Sequencer shows only in SEQ
await js(`(() => {
  const s = document.querySelector('[data-param="pm"] select')
  const o = [...s.options].find((o) => o.textContent.includes('SEQ'))
  Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, 'value').set.call(s, o.value)
  s.dispatchEvent(new Event('change', { bubbles: true }))
})()`)
await until('the sequencer', () =>
  js(
    `[...document.querySelectorAll('h4.subhead')].some((h) => h.textContent.startsWith('Sequencer')) || null`,
  ),
)

const problems = []
const seen = new Map()
for (const { tab, titles } of PAGES) {
  await openTab(tab)
  if (tab === 'System')
    await until('the System panels', () =>
      js(`document.querySelectorAll('details.flasher').length >= 6 || null`),
    )
  const found = await js(`(() => {
    const visible = (el) => el.getClientRects().length > 0
    return ${JSON.stringify(titles)}.flatMap((sel) =>
      [...document.querySelectorAll(sel)].filter(visible).map((el) => ({
        sel,
        title: [...el.childNodes].filter((n) => n.nodeType === 3).map((n) => n.textContent).join('').trim(),
        // the title's own text, the drawn icon and the link box a press lands on
        boxes: (() => {
          const t = [...el.childNodes].find((n) => n.nodeType === 3 && n.textContent.trim())
          const a = el.querySelector('a.help')
          if (!t || !a) return null
          const r = document.createRange()
          r.selectNodeContents(t)
          const v = (b) => [b.top, b.bottom]
          return { text: v(r.getBoundingClientRect()), icon: v(a.querySelector('svg').getBoundingClientRect()), link: v(a.getBoundingClientRect()) }
        })(),
        marks: [...el.querySelectorAll('[data-help]')].map((h) => ({
          topic: h.dataset.help,
          link: h.tagName === 'A',
          label: h.getAttribute('aria-label'),
          href: h.getAttribute('href'),
        })),
      })),
    )
  })()`)
  assert.ok(found.length > 0, `${tab}: no section titles found`)
  for (const { sel, title, marks, boxes } of found) {
    const where = `${tab} › ${sel} «${title}»`
    if (marks.length !== 1) {
      problems.push(`${where}: ${marks.length} help markers, expected 1`)
      continue
    }
    const [m] = marks
    const entry = MANUAL_HELP[m.topic]
    if (!entry) {
      problems.push(`${where}: topic ${m.topic} is not in MANUAL_HELP`)
      continue
    }
    seen.set(m.topic, { tab, link: m.link })
    if (!('anchor' in entry)) {
      if (m.link) problems.push(`${where}: a link for a topic without anchor`)
      continue
    }
    if (!m.link) problems.push(`${where}: no help link`)
    if (title && m.label !== `Help: ${title}`)
      problems.push(`${where}: labelled ${m.label}`)
    const mid = ([top, bottom]) => (top + bottom) / 2
    if (boxes && Math.abs(mid(boxes.text) - mid(boxes.icon)) > CENTRE_PX)
      problems.push(
        `${where}: icon centre ${Math.round(mid(boxes.icon))}, text centre ${Math.round(mid(boxes.text))}`,
      )
    if (boxes?.icon.some((y, i) => Math.abs(y - boxes.link[i]) > 1))
      problems.push(
        `${where}: link box ${boxes.link.map(Math.round)} is not its icon ${boxes.icon.map(Math.round)}`,
      )
    if (m.href !== MANUAL_PATH + entry.anchor)
      problems.push(`${where}: href ${m.href}, expected ${entry.anchor}`)
  }
}
const unseen = Object.keys(MANUAL_HELP).filter((t) => !seen.has(t))
assert.deepEqual(
  problems,
  [],
  `section titles and their help links:\n${problems.join('\n')}`,
)
assert.deepEqual(unseen, [], `topics no page rendered: ${unseen}`)

// each link opens the Tutorial tab, its frame landed on the part; a title it sits in stays as it was
const landed = []
let opened = 0
for (const [topic, { tab, link }] of seen) {
  if (!link) continue
  const anchor = MANUAL_HELP[topic].anchor
  await openTab(tab)
  const before = await js(
    `document.querySelector('a.help[data-help="${topic}"]').closest('details')?.open ?? null`,
  )
  // a real press at the icon: a synthetic click() would pass through pointer-events: none
  const at = await js(`(() => {
    const a = document.querySelector('a.help[data-help="${topic}"]')
    a.scrollIntoView({ block: 'center' })
    const r = a.getBoundingClientRect()
    const x = r.left + r.width / 2, y = r.top + r.height / 2
    return { x, y, hit: a.contains(document.elementFromPoint(x, y)) }
  })()`)
  if (!at.hit) {
    landed.push(`${topic}: a press on the icon does not reach the link`)
    continue
  }
  for (const type of ['mousePressed', 'mouseReleased'])
    await cdp('Input.dispatchMouseEvent', {
      type,
      x: at.x,
      y: at.y,
      button: 'left',
      clickCount: 1,
    })
  await until(`the tutorial at ${anchor}`, () =>
    js(`(() => {
      const f = document.querySelector('iframe.manual-frame')
      return (location.pathname + location.hash === ${JSON.stringify(MANUAL_PATH + anchor)} &&
        f?.contentWindow.location.hash === ${JSON.stringify(anchor)} &&
        f.contentDocument.readyState === 'complete') || null
    })()`),
  )
  await sleep(SETTLE_MS)
  const r = await js(`(() => {
    const w = document.querySelector('iframe.manual-frame').contentWindow
    const el = w.document.getElementById(${JSON.stringify(anchor.slice(1))})
    if (!el) return null
    return { top: el.getBoundingClientRect().top, margin: parseFloat(w.getComputedStyle(el).scrollMarginTop) || 0,
      room: w.document.documentElement.scrollHeight - (el.getBoundingClientRect().top + w.scrollY), viewport: w.innerHeight }
  })()`)
  opened++
  if (!r) landed.push(`${topic}: ${anchor} is not in the served tutorial`)
  else if (r.room >= r.viewport && Math.abs(r.top - r.margin) > TOLERANCE_PX)
    landed.push(
      `${topic}: ${anchor} at ${Math.round(r.top)} px, expected ${r.margin}`,
    )
  await openTab(tab)
  const after = await js(
    `document.querySelector('a.help[data-help="${topic}"]').closest('details')?.open ?? null`,
  )
  if (after !== before)
    landed.push(`${topic}: its click folded or unfolded the panel`)
}
assert.deepEqual(landed, [], `help links that miss:\n${landed.join('\n')}`)
assert.deepEqual(b.exceptions, [], `page errors: ${b.exceptions.join(' | ')}`)
console.log(
  `ok - ${seen.size} section titles on ${PAGES.length} pages carry their help marker; ${opened} links open the tutorial on their part`,
)
await b.close()
process.exit(0)
