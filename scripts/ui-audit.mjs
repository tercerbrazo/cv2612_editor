// UI invariants checked on whatever the page shows: run by test-browser.mjs on every view, card,
// popup and notice it opens. The page-side audit returns findings and counts; nothing is filtered here.

import { readFileSync } from 'node:fs'

const controlH = readFileSync(
  new URL('../src/_controls.sass', import.meta.url),
  'utf8',
).match(/^\$control-h: (\d+)px$/m)
if (!controlH) throw new Error('ui-audit: no $control-h in src/_controls.sass')
export const CONTROL_H = Number(controlH[1])

// Every font size the app renders, in px, as measured: the app has no type tokens yet (the tutorial
// has --step-*). A new size fails until it is added here on purpose.
export const FONT_SCALE = [
  10.2, 10.5, 10.8, 11, 11.952, 12, 12.4, 13, 14, 14.04, 15, 16, 17, 18, 20,
  23.4, 25.6, 30, 38.4, 104,
]

// what floats over the page: what lies under one is hidden, not checked
export const OVERLAYS =
  '.modal, [role="dialog"], [role="alertdialog"], .share-notice'

// selector -> why it may break a rule; matched with Element.closest
export const ALLOW = {
  smallButton: {
    '.bind-row':
      'a segment of the axis bind strip; the bordered strip is the control',
    'button.voice':
      'a voice number heading the patch grid, a double-click target',
    'button.grip': 'a drag handle beside the sound name',
    '.op-reset': "the × in an operator's header row",
    'button.help':
      'a help icon after a section title; under a coarse pointer it takes 44 px',
  },
  // a title's decoration, not one of a row of controls
  notInRow: {
    'button.help': 'a help icon after a section title, sized to the text',
  },
  overflow: {},
  contrast: {
    '.slider.inert':
      'a parameter with no effect right now, dimmed like a disabled control',
    '.anchor': 'a heading anchor: faint at rest, full on hover and focus',
    '.trim.idle': 'an idle trimmer in the tutorial lab, dimmed as inactive',
    '.mod-chain .off':
      'an off stage of the modulation chain, dimmed as inactive',
    '.voices .cell:not(.lit)':
      'a silent voice in the Monitor; a sounding one lights up',
    '.pch.empty, .pch.stale':
      'a Monitor channel row with no recent program change, dimmed as empty',
    '.legend span.off, .stats span.off':
      'a disconnected input in the Monitor, greyed as inactive',
  },
  overlap: {},
}

// runs in the page: `(${auditPage})(${JSON.stringify(opts)})`
export function auditPage({ allow, fontScale, controlH, overlays }) {
  const px = (v) => Number.parseFloat(v) || 0
  const allowed = (el, table) => {
    for (const [sel, why] of Object.entries(table))
      if (el.closest(sel)) return why
    return null
  }
  const seen = (el) =>
    el.getClientRects().length > 0 &&
    el.checkVisibility({
      visibilityProperty: true,
      contentVisibilityAuto: true,
    })
  const box = (el) => el.getBoundingClientRect()
  const meets = (a, b) =>
    Math.min(a.right, b.right) - Math.max(a.left, b.left) > 1 &&
    Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top) > 1
  const floating = [...document.querySelectorAll(overlays)].filter(seen)
  const covered = (el) =>
    floating.some(
      (o) => !o.contains(el) && !el.contains(o) && meets(box(o), box(el)),
    )
  const shown = (el) => seen(el) && !covered(el)
  const name = (el) => {
    const id = el.id ? `#${el.id}` : ''
    const cls = [...el.classList]
      .slice(0, 2)
      .map((c) => `.${c}`)
      .join('')
    const text = (
      el.textContent ||
      el.getAttribute('aria-label') ||
      el.title ||
      ''
    )
      .trim()
      .slice(0, 24)
    return `${el.tagName.toLowerCase()}${id}${cls}${text ? ` «${text}»` : ''}`
  }
  const findings = []
  const flag = (check, el, what) => findings.push({ check, el: name(el), what })
  const allowedHits = []
  const allowOr = (check, el, table, what) => {
    const why = allowed(el, table)
    if (why) allowedHits.push({ check, el: name(el), why })
    else flag(check, el, what)
  }

  // 1. buttons: rows of siblings, equal box, font and centre; nothing under the control box
  const allButtons = [
    ...document.querySelectorAll('button, label.file'),
  ].filter(seen)
  const buttons = allButtons.filter((b) => !covered(b))
  const byParent = new Map()
  for (const b of buttons) {
    // a row of its own
    const alone = allowed(b, allow.notInRow)
    if (alone) allowedHits.push({ check: 1, el: name(b), why: alone })
    const k = alone ? b : b.parentElement
    if (!byParent.has(k)) byParent.set(k, [])
    byParent.get(k).push(b)
  }
  let rows = 0
  let inRows = 0
  for (const group of byParent.values()) {
    const left = [...group]
    while (left.length) {
      const first = left.shift()
      const r0 = box(first)
      const row = [first]
      for (let i = left.length - 1; i >= 0; i--) {
        const r = box(left[i])
        if (r.top < r0.bottom && r.bottom > r0.top)
          row.push(...left.splice(i, 1))
      }
      rows++
      inRows += row.length
      if (row.length < 2) continue
      const h = row.map((b) => box(b).height)
      const mid = row.map((b) => box(b).top + box(b).height / 2)
      const font = row.map((b) => getComputedStyle(b).fontSize)
      if (Math.max(...h) - Math.min(...h) > 1)
        flag(
          1,
          row[0],
          `row heights ${row.map((b, i) => `${name(b)}=${h[i].toFixed(0)}`).join(', ')}`,
        )
      if (new Set(font).size > 1)
        flag(
          1,
          row[0],
          `row font sizes ${row.map((b, i) => `${name(b)}=${font[i]}`).join(', ')}`,
        )
      if (Math.max(...mid) - Math.min(...mid) > 1)
        flag(
          1,
          row[0],
          `row centres differ by ${(Math.max(...mid) - Math.min(...mid)).toFixed(1)} px`,
        )
    }
  }
  for (const b of buttons)
    if (box(b).height < controlH - 1)
      allowOr(
        1,
        b,
        allow.smallButton,
        `${box(b).height.toFixed(0)} px tall, under the ${controlH} px control box`,
      )

  // text-bearing elements: those owning a non-blank text node
  const textEls = new Set()
  const walk = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT)
  for (let n = walk.nextNode(); n; n = walk.nextNode())
    if (n.nodeValue.trim() && n.parentElement && seen(n.parentElement))
      textEls.add(n.parentElement)
  const allTexts = [...textEls].filter(
    (el) => !el.closest('svg, script, style, option'),
  )
  const texts = allTexts.filter((el) => !covered(el))

  // 2. no text overflowing a box that does not scroll; ellipsis is intended truncation
  let ellipsis = 0
  for (const el of texts) {
    const cs = getComputedStyle(el)
    if (cs.display === 'inline' || cs.display === 'contents') continue
    if (cs.textOverflow === 'ellipsis') {
      ellipsis++
      continue
    }
    const scrolls = (v) => v === 'auto' || v === 'scroll'
    if (el.scrollWidth > el.clientWidth + 1 && !scrolls(cs.overflowX))
      allowOr(
        2,
        el,
        allow.overflow,
        `text ${el.scrollWidth} px wide in ${el.clientWidth} px`,
      )
    else if (
      el.scrollHeight > el.clientHeight + 1 &&
      !scrolls(cs.overflowY) &&
      cs.overflowY !== 'visible'
    )
      allowOr(
        2,
        el,
        allow.overflow,
        `text ${el.scrollHeight} px tall in ${el.clientHeight} px, clipped`,
      )
  }

  // 3. font sizes from the scale
  const sizes = new Map()
  for (const el of texts) {
    const s = px(getComputedStyle(el).fontSize)
    if (!sizes.has(s)) sizes.set(s, el)
    if (!fontScale.includes(s))
      flag(3, el, `font-size ${s}px is not in the scale`)
  }

  // 4. contrast, WCAG 2: 4.5:1, 3:1 for large text; disabled controls are exempt
  // rgb()/rgba() in 0-255, color(srgb …) in 0-1; anything else is a finding, not a guess
  const rgba = (c) => {
    const m = c.match(/[\d.]+/g)?.map(Number) ?? []
    if (c.startsWith('rgb') && m.length >= 3)
      return { r: m[0], g: m[1], b: m[2], a: m[3] ?? 1 }
    if (c.startsWith('color(srgb') && m.length >= 3)
      return { r: m[0] * 255, g: m[1] * 255, b: m[2] * 255, a: m[3] ?? 1 }
    throw new Error(`ui-audit: unread colour ${c}`)
  }
  const over = (top, under) => ({
    r: top.r * top.a + under.r * (1 - top.a),
    g: top.g * top.a + under.g * (1 - top.a),
    b: top.b * top.a + under.b * (1 - top.a),
    a: 1,
  })
  // what is painted under the text's centre, siblings laid under it included (a slider's value
  // sits on its track); the driver makes the viewport as tall as the page so every point is hit
  let unhit = 0
  const background = (el) => {
    const r = box(el)
    const under = document
      .elementsFromPoint(r.left + r.width / 2, r.top + r.height / 2)
      .filter((e) => e === el || !el.contains(e))
    if (!under.length) unhit++
    const stack = under.length
      ? under
      : (() => {
          const up = []
          for (let e = el.parentElement; e; e = e.parentElement) up.push(e)
          return up
        })()
    const layers = []
    for (const e of stack) {
      const c = rgba(getComputedStyle(e).backgroundColor)
      if (c.a > 0) layers.push(c)
      if (c.a >= 1) break
    }
    let bg = { r: 255, g: 255, b: 255, a: 1 }
    for (const l of layers.reverse()) bg = over(l, bg)
    return bg
  }
  const lum = ({ r, g, b }) => {
    const ch = (v) => {
      const s = v / 255
      return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4
    }
    return 0.2126 * ch(r) + 0.7152 * ch(g) + 0.0722 * ch(b)
  }
  let disabled = 0
  for (const el of texts) {
    if (el.closest(':disabled, [aria-disabled="true"], .disabled, [inert]')) {
      disabled++
      continue
    }
    const cs = getComputedStyle(el)
    let alpha = 1
    for (let e = el; e; e = e.parentElement)
      alpha *= px(getComputedStyle(e).opacity)
    const bg = background(el)
    const fg = rgba(cs.color)
    const seenFg = over({ ...fg, a: fg.a * alpha }, bg)
    const [hi, lo] = [lum(seenFg), lum(bg)].sort((a, b) => b - a)
    const ratio = (hi + 0.05) / (lo + 0.05)
    const size = px(cs.fontSize)
    const large = size >= 24 || (size >= 18.66 && Number(cs.fontWeight) >= 700)
    // a lone glyph (×, ▶) is a graphical control: WCAG 1.4.11 asks 3:1
    const glyph = !/[\p{L}\p{N}]/u.test(el.textContent)
    if (ratio < (large || glyph ? 3 : 4.5))
      allowOr(
        4,
        el,
        allow.contrast,
        `contrast ${ratio.toFixed(2)}:1 (${cs.color} at opacity ${alpha.toFixed(2)})`,
      )
  }

  // 5. no sideways page scroll; no two controls on top of each other
  const pageOverflow = document.documentElement.scrollWidth - window.innerWidth
  const controls = [
    ...document.querySelectorAll(
      'button, a[href], input, select, textarea, summary, label.file, [tabindex]:not([tabindex="-1"])',
    ),
  ].filter((el) => shown(el) && !el.closest('label.file input'))
  let pairs = 0
  for (let i = 0; i < controls.length; i++) {
    // line boxes: a link that wraps is two rectangles, not their bounding box
    const a = [...controls[i].getClientRects()]
    for (let j = i + 1; j < controls.length; j++) {
      const [x, y] = [controls[i], controls[j]]
      if (x.contains(y) || y.contains(x)) continue
      pairs++
      const hit = a.flatMap((ra) =>
        [...y.getClientRects()]
          .filter((rb) => meets(ra, rb))
          .map((rb) => [ra, rb]),
      )[0]
      const w = hit
        ? Math.min(hit[0].right, hit[1].right) -
          Math.max(hit[0].left, hit[1].left)
        : 0
      const h = hit
        ? Math.min(hit[0].bottom, hit[1].bottom) -
          Math.max(hit[0].top, hit[1].top)
        : 0
      if (hit)
        allowOr(
          5,
          x,
          allow.overlap,
          `overlaps ${name(y)} by ${w.toFixed(0)}×${h.toFixed(0)} px`,
        )
    }
  }

  // 6. every open dialog has a visible way out
  const dialogs = [
    ...document.querySelectorAll('[role="dialog"], [role="alertdialog"]'),
  ].filter(seen)
  for (const d of dialogs) {
    const out = [...d.querySelectorAll('button')]
      .filter(seen)
      .find((b) =>
        /not now|cancel|close|dismiss|×|✕/i.test(
          `${b.textContent} ${b.title} ${b.getAttribute('aria-label') ?? ''}`,
        ),
      )
    if (!out) flag(6, d, 'no visible close or cancel button')
  }

  // 7. action rows: one line, no item pushed away, first item on a column the panel already uses
  const allActionRows = [
    ...document.querySelectorAll('.actions, .card-actions'),
  ].filter(seen)
  const actionRows = allActionRows.filter((r) => !covered(r))
  for (const row of actionRows) {
    const items = [...row.children].filter(seen)
    const gap = px(getComputedStyle(row).columnGap) || 0
    const rs = items.map(box)
    for (let i = 1; i < rs.length; i++) {
      if (rs[i].top >= rs[i - 1].bottom) continue
      const space = rs[i].left - rs[i - 1].right
      if (space > Math.max(24, 2 * gap))
        flag(
          7,
          row,
          `${name(items[i])} sits ${space.toFixed(0)} px from ${name(items[i - 1])}`,
        )
    }
    const panel =
      row.closest('details, section, [role="dialog"], .modal-content') ??
      row.parentElement
    const lefts = [
      ...panel.querySelectorAll(
        'button, select, input, label.file, summary, p, .label',
      ),
    ]
      .filter((e) => seen(e) && !row.contains(e))
      .map((e) => box(e).left)
    for (const other of actionRows)
      if (other !== row && other.firstElementChild) lefts.push(box(other).left)
    const content = (e) => {
      const cs = getComputedStyle(e)
      const b = box(e)
      return [
        b.left + px(cs.borderLeftWidth) + px(cs.paddingLeft),
        b.right - px(cs.borderRightWidth) - px(cs.paddingRight),
      ]
    }
    lefts.push(content(panel)[0], content(row.parentElement)[0])
    const rights = [content(panel)[1], content(row.parentElement)[1]]
    const first = rs[0]
    const last = rs.at(-1)
    if (
      first &&
      !lefts.some((l) => Math.abs(l - first.left) <= 1) &&
      !rights.some((r) => Math.abs(r - last.right) <= 1)
    )
      flag(
        7,
        row,
        `runs ${first.left.toFixed(0)}–${last.right.toFixed(0)} px, on no edge or column of its panel`,
      )
  }

  return {
    findings,
    allowedHits,
    counts: {
      buttons: buttons.length,
      buttonsCovered: allButtons.length - buttons.length,
      buttonsInRows: inRows,
      rows,
      texts: texts.length,
      textsCovered: allTexts.length - texts.length,
      ellipsis,
      disabled,
      unhit,
      sizes: [...sizes.keys()].sort((a, b) => a - b),
      controls: controls.length,
      pairs,
      pageOverflow,
      dialogs: dialogs.length,
      overlays: floating.length,
      actionRows: actionRows.length,
      actionRowsCovered: allActionRows.length - actionRows.length,
    },
  }
}

// the same totals counted another way, so a check that read nothing cannot pass
export function recountPage() {
  const shown = (el) => {
    const cs = getComputedStyle(el)
    const r = el.getBoundingClientRect()
    if (!(r.width || r.height) && !el.getClientRects().length) return false
    for (let e = el; e; e = e.parentElement) {
      const s = getComputedStyle(e)
      if (s.display === 'none' || s.contentVisibility === 'hidden') return false
    }
    return cs.visibility === 'visible'
  }
  const texts = new Set()
  for (const el of document.body.querySelectorAll('*'))
    if (
      !el.closest('svg, script, style, option') &&
      !el.closest('details:not([open]) > :not(summary)') &&
      [...el.childNodes].some((n) => n.nodeType === 3 && n.nodeValue.trim()) &&
      shown(el)
    )
      texts.add(el)
  return {
    buttons: [...document.querySelectorAll('button, label.file')].filter(shown)
      .length,
    texts: texts.size,
    dialogs: [
      ...document.querySelectorAll('[role="dialog"], [role="alertdialog"]'),
    ].filter(shown).length,
    actionRows: [
      ...document.querySelectorAll('.actions, .card-actions'),
    ].filter(shown).length,
  }
}
