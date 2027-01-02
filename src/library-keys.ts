import type { KeyboardEvent } from 'react'

const ROW = '.instrument-entry > a'
const TAB = '.browser-tabs a'
const PANEL = '.library-panel'
const BUTTONS = `${PANEL} button:not(:disabled)`

// what an arrow leads to, by where things are on screen: ↑ ↓ keep to the column while it has more;
// ← → go to the nearest one of the next column
const beside = (from: HTMLElement, rows: HTMLElement[], key: string) => {
  const at = from.getBoundingClientRect()
  const vertical = key === 'ArrowUp' || key === 'ArrowDown'
  const sign = key === 'ArrowDown' || key === 'ArrowRight' ? 1 : -1
  let best: HTMLElement | undefined
  let bestScore = Number.POSITIVE_INFINITY
  for (const row of rows) {
    const r = row.getBoundingClientRect()
    const dx = r.left - at.left
    const dy = r.top - at.top
    const ahead = sign * (vertical ? dy : dx)
    if (ahead < 1) continue
    // a whole screen of distance outweighs any other: the same column first, then the next one
    const score = vertical
      ? Math.abs(dx) * 1e5 + ahead
      : ahead * 1e5 + Math.abs(dy)
    if (score < bestScore) {
      best = row
      bestScore = score
    }
  }
  return best
}

// the panel's buttons sit in lines of unequal ones: ← → stay on the line, ↑ ↓ go to the next line
const onPanel = (from: HTMLElement, buttons: HTMLElement[], key: string) => {
  const x = (e: HTMLElement) => e.getBoundingClientRect().left
  const y = (e: HTMLElement) => e.getBoundingClientRect().top
  const by = key === 'ArrowDown' || key === 'ArrowRight' ? 1 : -1
  const vertical = key === 'ArrowUp' || key === 'ArrowDown'
  const ahead = (e: HTMLElement) =>
    by * (vertical ? y(e) - y(from) : x(e) - x(from))
  const off = (e: HTMLElement) =>
    Math.abs(vertical ? x(e) - x(from) : y(e) - y(from))
  return buttons
    .filter((e) => ahead(e) > 1 && (vertical || off(e) < 1))
    .sort((a, b) => ahead(a) - ahead(b) || off(a) - off(b))[0]
}

// a library's keys: arrows walk the rows and, past the last column, the side panel's buttons;
// Space plays the picked row's preview, Enter loads it; Tab and Shift+Tab on a row or a tab change
// tab, elsewhere they step as usual. Text fields keep their own keys
export const onLibraryKey = (e: KeyboardEvent<HTMLElement>) => {
  if (e.altKey || e.ctrlKey || e.metaKey) return
  if (e.shiftKey && e.key !== 'Tab') return
  const t = e.target as HTMLElement
  if (t.matches('input')) return
  const all = (sel: string) => [
    ...e.currentTarget.querySelectorAll<HTMLElement>(sel),
  ]
  const arrow = e.key.startsWith('Arrow')
  const rows = all(ROW)
  const row = t.matches(ROW) ? t : undefined
  const picked = rows.find((r) => r.matches('.picked > a')) ?? rows[0]
  let to: HTMLElement | undefined
  const tabs = all(TAB)
  const onTab = t.matches(TAB)
  const turn = (by: number) => {
    const active = tabs.findIndex((a) => a.matches('.active'))
    to = tabs[(active + by + tabs.length) % tabs.length]
    // the tab first: a list with rows takes the focus from it as it opens
    to.focus()
    to.click()
  }
  if (e.key === 'Tab' && (onTab || row)) {
    // the dialog's own Tab would move on from here
    e.stopPropagation()
    e.preventDefault()
    return turn(e.shiftKey ? -1 : 1)
  }
  if (row && arrow) {
    to = beside(row, rows, e.key)
    if (!to && e.key === 'ArrowRight')
      to =
        e.currentTarget.querySelector<HTMLElement>(
          `${PANEL} .item .toolbar button`,
        ) ?? undefined
  } else if (row && e.key === 'Home') to = rows[0]
  else if (row && e.key === 'End') to = rows.at(-1)
  else if (row && e.key === ' ') {
    if (!e.repeat) all(`${PANEL} button.preview`)[0]?.click()
  } else if (arrow && t.matches(BUTTONS))
    to =
      onPanel(t, all(BUTTONS), e.key) ??
      (e.key === 'ArrowLeft' ? picked : undefined)
  else if (onTab && e.key === 'ArrowDown') to = picked
  else if (onTab && (e.key === 'ArrowLeft' || e.key === 'ArrowRight'))
    return turn(e.key === 'ArrowRight' ? 1 : -1)
  else return
  // at an edge nothing moves, the list included
  e.preventDefault()
  to?.focus()
}
