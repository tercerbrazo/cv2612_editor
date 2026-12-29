// Every section title on every page carries its help icon; a press shows the tutorial's opening lines, whose
// button opens the Tutorial tab on that part. At desktop widths with a mouse, at phone widths with a finger.
import assert from 'node:assert/strict'
import { MANUAL_HELP } from '../src/manual-help.ts'
import { ADMIN_HASH, MANUAL_FILE, MANUAL_PATH } from '../src/use-hash-view.ts'
import { docFile } from '../src/utils/lang.ts'
import {
  CARD_FALLBACK,
  CARD_TEXT,
  manualExcerpt,
  manualHeading,
  manualLang,
} from '../src/utils/manualExcerpt.ts'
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

// any view link in the header, Monitor included: it sits in the ☰ menu
const openTab = async (tab) => {
  const link = `[...document.querySelectorAll('.app-header a[data-view]')].find((a) => a.textContent.trim() === ${JSON.stringify(tab)})`
  if (await js(`!!${link}.closest('[role="menu"][hidden]')`))
    await js(`document.querySelector('.more-menu > button').click()`)
  await js(`${link}.click()`)
  await until(`the ${tab} view`, () =>
    js(`${link}.classList.contains('active') || null`),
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
          const a = el.querySelector('button.help')
          if (!t || !a) return null
          const r = document.createRange()
          r.selectNodeContents(t)
          const v = (b) => [b.top, b.bottom]
          return { text: v(r.getBoundingClientRect()), icon: v(a.querySelector('svg').getBoundingClientRect()), link: v(a.getBoundingClientRect()) }
        })(),
        marks: [...el.querySelectorAll('[data-help]')].map((h) => ({
          topic: h.dataset.help,
          link: h.tagName === 'BUTTON',
          label: h.getAttribute('aria-label'),
          popup: h.getAttribute('aria-haspopup'),
          expanded: h.getAttribute('aria-expanded'),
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
    if (m.popup !== 'dialog' || m.expanded !== 'false')
      problems.push(
        `${where}: aria-haspopup ${m.popup}, aria-expanded ${m.expanded} while closed`,
      )
  }
}
const unseen = Object.keys(MANUAL_HELP).filter((t) => !seen.has(t))
assert.deepEqual(
  problems,
  [],
  `section titles and their help links:\n${problems.join('\n')}`,
)
assert.deepEqual(unseen, [], `topics no page rendered: ${unseen}`)

const served = await (await fetch(b.origin + MANUAL_FILE)).text()
const press = async (x, y) => {
  for (const type of ['mousePressed', 'mouseReleased'])
    await cdp('Input.dispatchMouseEvent', {
      type,
      x,
      y,
      button: 'left',
      clickCount: 1,
    })
}
const tap = async (x, y) => {
  await cdp('Input.dispatchTouchEvent', {
    type: 'touchStart',
    touchPoints: [{ x, y }],
  })
  await cdp('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] })
}
const pressEsc = async () => {
  for (const type of ['keyDown', 'keyUp'])
    await cdp('Input.dispatchKeyEvent', {
      type,
      key: 'Escape',
      code: 'Escape',
      windowsVirtualKeyCode: 27,
    })
}
const icon = (topic) =>
  `document.querySelector('button.help[data-help="${topic}"]')`
// where a press lands on the icon; `off` moves it toward the edge of a finger's target, inward
const iconAt = (topic, off = 0) =>
  js(`(() => {
    const a = ${icon(topic)}
    a.scrollIntoView({ block: 'center' })
    const r = a.getBoundingClientRect()
    const cx = r.left + r.width / 2
    const x = cx + (cx > innerWidth / 2 ? -1 : 1) * ${off}, y = r.top + r.height / 2
    return { x, y, hit: a.contains(document.elementFromPoint(x, y)) }
  })()`)
const card = () =>
  js(`(() => {
    const c = document.querySelector('.help-card')
    const a = document.querySelector('button.help[aria-expanded="true"]')
    if (!c) return { open: false, expanded: !!a, focus: document.activeElement?.dataset?.help ?? null }
    const r = c.getBoundingClientRect()
    const p = c.querySelector('.excerpt')
    const o = c.querySelector('.open-manual').getBoundingClientRect()
    const ox = o.left + o.width / 2, oy = o.top + o.height / 2
    return {
      open: true,
      expanded: !!a,
      label: c.closest('[role=dialog]')?.getAttribute('aria-label'),
      modal: c.closest('[role=dialog]')?.getAttribute('aria-modal'),
      focusInside: c.closest('[role=dialog]').contains(document.activeElement),
      excerpt: p.textContent,
      lang: c.getAttribute('lang'),
      title: [...(c.querySelector('.title')?.childNodes ?? [])].filter((n) => n.nodeType === 3).map((n) => n.textContent).join('').trim(),
      close: c.querySelector('.title .x-button')?.getAttribute('aria-label'),
      open: c.querySelector('.open-manual')?.textContent,
      onScreen: r.left >= 0 && r.top >= 0 && r.right <= innerWidth && r.bottom <= innerHeight,
      clipped: p.scrollWidth > p.clientWidth || p.scrollHeight > p.clientHeight,
      button: { x: ox, y: oy, hit: c.querySelector('.open-manual').contains(document.elementFromPoint(ox, oy)) },
    }
  })()`)
const opened = (what) =>
  until(what, async () => {
    const c = await card()
    return (c.open && c.excerpt !== '…' && c) || null
  })
const closed = (what) =>
  until(what, async () => {
    const c = await card()
    return (!c.open && c) || null
  })

// the card speaks the tutorial page's language: its words from the table, its title from the page
const lang = manualLang(served)
const words = CARD_TEXT[lang]
assert.equal(
  lang,
  /<html\b[^>]*\slang="([a-z]+)/.exec(served)?.[1],
  'the tutorial page names its language, and the card has words for it',
)

// a tutorial that cannot be read says so, and the next open reads it again
await openTab('Editor')
await js(`(() => {
  window.__fetch = window.fetch
  window.fetch = (u, o) => String(u).includes(${JSON.stringify(MANUAL_FILE)})
    ? Promise.resolve(new Response('', { status: 404 }))
    : window.__fetch(u, o)
})()`)
{
  const at = await iconAt('patch')
  await press(at.x, at.y)
  const c = await opened('the Patch card, tutorial unreadable')
  const en = CARD_TEXT[CARD_FALLBACK]
  assert.deepEqual(
    [c.excerpt, c.title, c.lang, c.open, c.close],
    [en.unreadable, MANUAL_HELP.patch.name, CARD_FALLBACK, en.open, en.close],
    "an unreadable tutorial: the editor's own words and section name",
  )
  await pressEsc()
  await closed('the unreadable card')
  await js(`window.fetch = window.__fetch`)
  await press(at.x, at.y)
  const again = await opened('the Patch card, tutorial back')
  assert.equal(
    again.excerpt,
    manualExcerpt(served, MANUAL_HELP.patch.anchor.slice(1)),
    'a failed read is not kept: the next open reads the tutorial',
  )
  await pressEsc()
  await closed('the Patch card')
}

// the card: the tutorial's own lines, Esc, a second press and a press outside close it, and its
// button lands on the part; a title it sits in stays as it was
const missed = []
let shown = 0
for (const [topic, { tab, link }] of seen) {
  if (!link) continue
  const { anchor } = MANUAL_HELP[topic]
  const where = `${topic} (${tab})`
  const expected = manualExcerpt(served, anchor.slice(1))
  const heading = manualHeading(served, anchor.slice(1))
  await openTab(tab)
  const fold = () => js(`${icon(topic)}.closest('details')?.open ?? null`)
  const before = await fold()
  let at = await iconAt(topic)
  // a real press: a synthetic click() would pass through pointer-events: none
  if (!at.hit) {
    missed.push(`${where}: a press on the icon does not reach it`)
    continue
  }
  const scrolled = await js('scrollY')
  await press(at.x, at.y)
  let c = await opened(`${where}: its card`)
  if ((await js('scrollY')) !== scrolled)
    missed.push(`${where}: opening the card scrolled the page`)
  if (c.excerpt !== expected)
    missed.push(
      `${where}: card says «${c.excerpt}», the tutorial «${expected}»`,
    )
  if (
    c.title !== heading ||
    c.lang !== lang ||
    c.open !== words.open ||
    c.close !== words.close
  )
    missed.push(
      `${where}: title «${c.title}», lang ${c.lang}, «${c.open}», «${c.close}»; the tutorial: «${heading}» in ${lang}`,
    )
  if (
    !c.expanded ||
    c.label !== `${words.help}: ${heading}` ||
    !c.focusInside ||
    c.modal
  )
    missed.push(
      `${where}: expanded ${c.expanded}, labelled ${c.label}, focus inside ${c.focusInside}, aria-modal ${c.modal}`,
    )
  if (!c.onScreen || c.clipped)
    missed.push(
      `${where}: card on screen ${c.onScreen}, text clipped ${c.clipped}`,
    )
  shown++
  await pressEsc()
  c = await closed(`${where}: Esc`)
  if (c.expanded || c.focus !== topic)
    missed.push(
      `${where}: after Esc expanded ${c.expanded}, focus on ${c.focus}`,
    )
  at = await iconAt(topic)
  await press(at.x, at.y)
  await opened(`${where}: open again`)
  await press(at.x, at.y)
  await closed(`${where}: a second press`)
  await press(at.x, at.y)
  await opened(`${where}: open a third time`)
  await press(4, 4)
  await closed(`${where}: a press outside`)
  if ((await fold()) !== before)
    missed.push(`${where}: a press on its icon folded or unfolded the panel`)
  at = await iconAt(topic)
  await press(at.x, at.y)
  c = await opened(`${where}: open for the manual`)
  await press(c.button.x, c.button.y)
  await until(`${where}: the tutorial at ${anchor}`, () =>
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
  if (!r) missed.push(`${where}: ${anchor} is not in the served tutorial`)
  else if (r.room >= r.viewport && Math.abs(r.top - r.margin) > TOLERANCE_PX)
    missed.push(
      `${where}: ${anchor} at ${Math.round(r.top)} px, expected ${r.margin}`,
    )
  if ((await card()).open)
    missed.push(`${where}: the card stays over the tutorial`)
}
// the page stays live under a card: another section's icon opens its own with one press
await openTab('Editor')
let at = await iconAt('patch')
await press(at.x, at.y)
await opened('the Patch card')
at = await iconAt('instrument')
await press(at.x, at.y)
await until('one press from the Patch card to the Instrument card', () =>
  js(
    `(document.querySelectorAll('.help-card').length === 1 && [...document.querySelectorAll('[role=dialog]')].some((d) => d.getAttribute('aria-label') === ${JSON.stringify(`${words.help}: ${manualHeading(served, MANUAL_HELP.instrument.anchor.slice(1))}`)})) || null`,
  ),
)
await pressEsc()
await closed('the Instrument card')
// an icon near the bottom of the window opens its card above it
{
  const at = await js(`(() => {
    const a = ${icon('patch')}
    window.scrollBy(0, a.getBoundingClientRect().bottom - (innerHeight - 30))
    const r = a.getBoundingClientRect()
    return { x: r.left + r.width / 2, y: r.top + r.height / 2, top: r.top }
  })()`)
  await press(at.x, at.y)
  await opened('the Patch card at the bottom of the window')
  const r = await js(
    `(() => { const r = document.querySelector('.help-card').getBoundingClientRect(); return { top: r.top, bottom: r.bottom } })()`,
  )
  assert.ok(
    r.top >= 0 && r.bottom <= at.top,
    `card at ${r.top}..${r.bottom}, icon top ${at.top}: not above it`,
  )
  await pressEsc()
  await closed('the card above its icon')
}
// Ctrl-click on Open in manual: a new tab at the part, this one stays where it was
{
  const at = await iconAt('patch')
  await press(at.x, at.y)
  const open = await opened('the Patch card, for a new tab')
  const pages = async () =>
    (await cdp('Target.getTargets')).targetInfos.filter(
      (t) => t.type === 'page',
    )
  const before = (await pages()).length
  for (const type of ['mousePressed', 'mouseReleased'])
    await cdp('Input.dispatchMouseEvent', {
      type,
      x: open.button.x,
      y: open.button.y,
      button: 'left',
      clickCount: 1,
      modifiers: 2,
    })
  const tab = await until(
    'a new tab at the Patch part',
    async () =>
      (await pages()).find((t) =>
        t.url.endsWith(MANUAL_PATH + MANUAL_HELP.patch.anchor),
      ) ?? null,
  )
  assert.equal((await pages()).length, before + 1, 'one new tab')
  assert.notEqual(
    await js('location.pathname'),
    MANUAL_PATH,
    'Ctrl-click leaves this tab on the editor',
  )
  await closed('the card after a Ctrl-click')
  await cdp('Target.closeTarget', { targetId: tab.targetId })
}
assert.deepEqual(missed, [], `help cards that miss:\n${missed.join('\n')}`)

// ES|EN picks the tutorial page the card reads: with ES, the Spanish page's own words and title
{
  const esFile = docFile(MANUAL_FILE, 'es')
  const spanish = await (await fetch(b.origin + esFile)).text()
  const id = MANUAL_HELP.patch.anchor.slice(1)
  assert.equal(manualLang(spanish), 'es', `${esFile} names its language es`)
  assert.notEqual(
    manualExcerpt(spanish, id),
    manualExcerpt(served, id),
    'the two pages say the Patch part in different words, or this check proves nothing',
  )
  await js(`document.querySelector('.lang-switch input[value="es"]').click()`)
  const at = await iconAt('patch')
  await press(at.x, at.y)
  const c = await opened('the Patch card with ES picked')
  const es = CARD_TEXT.es
  assert.deepEqual(
    [c.lang, c.excerpt, c.title, c.open, c.close, c.label?.split(':')[0]],
    [
      'es',
      manualExcerpt(spanish, id),
      manualHeading(spanish, id),
      es.open,
      es.close,
      es.help,
    ],
    `ES picked: the card reads ${esFile}, in Spanish`,
  )
  await pressEsc()
  await closed('the Spanish card')
  await js(`document.querySelector('.lang-switch input[value="en"]').click()`)
}

// a phone: a tap opens and closes the card, which fits the screen with its button in reach, and
// the icon takes a finger's 44 px (WCAG 2.5.5) around its 14 px drawing
const PHONES = [390, 360]
const FINGER_PX = 20
await cdp('Emulation.setTouchEmulationEnabled', {
  enabled: true,
  maxTouchPoints: 5,
})
await cdp('Emulation.setEmulatedMedia', {
  features: [
    { name: 'pointer', value: 'coarse' },
    { name: 'hover', value: 'none' },
  ],
})
const phone = []
let tapped = 0
for (const width of PHONES) {
  await cdp('Emulation.setDeviceMetricsOverride', {
    width,
    height: 780,
    deviceScaleFactor: 2,
    // a phone would lay the editor out 980 px wide (no viewport meta) and zoom out; this is 390 px of layout
    mobile: false,
  })
  for (const [topic, { tab, link }] of seen) {
    if (!link || tab === 'Monitor') continue
    const where = `${topic} at ${width} px`
    await openTab(tab)
    const edge = await iconAt(topic, FINGER_PX)
    if (!edge.hit)
      phone.push(`${where}: a finger ${FINGER_PX} px off the icon misses it`)
    const at = await iconAt(topic)
    await tap(at.x, at.y)
    const c = await opened(`${where}: a tap`)
    if (!c.onScreen || c.clipped)
      phone.push(
        `${where}: card on screen ${c.onScreen}, text clipped ${c.clipped}`,
      )
    if (!c.button.hit)
      phone.push(`${where}: its Open in manual button is covered`)
    await tap(at.x, at.y)
    await closed(`${where}: a second tap`)
    tapped++
  }
}
assert.deepEqual(phone, [], `help cards on a phone:\n${phone.join('\n')}`)
assert.deepEqual(b.exceptions, [], `page errors: ${b.exceptions.join(' | ')}`)
console.log(
  `ok - ${seen.size} section titles on ${PAGES.length} pages carry their help marker; ${shown} cards show the tutorial's own lines, titled and worded in the page's language (${lang}; ES reads the Spanish page), close on Esc, a second press and outside, and open it on their part; ${tapped} taps at ${PHONES.join(' and ')} px fit the screen`,
)
await b.close()
process.exit(0)
