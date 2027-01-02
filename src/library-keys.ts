import { type KeyboardEvent, type RefObject, useLayoutEffect } from 'react'

const ROW = '.instrument-entry > a'
const TAB = '.browser-tabs a'
const TOOL = '.library-tools :is(select, .toolbar button)'

// the row an arrow leads to, by where the rows are on screen: ↑ ↓ keep to the column, across
// groups, while it has a row there; ← → go to the nearest row of the next column
const rowBeside = (from: HTMLElement, rows: HTMLElement[], key: string) => {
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

// a library's keys: arrows walk the rows, Space plays the row's preview, Enter is the row's click;
// Tab and Shift+Tab on a row or a tab change tab. ↑ from the first row reaches the tools, where Tab
// steps as usual. Fields, pickers and buttons keep their own keys
export const onLibraryKey = (e: KeyboardEvent<HTMLElement>) => {
  if (e.altKey || e.ctrlKey || e.metaKey) return
  if (e.shiftKey && e.key !== 'Tab') return
  const t = e.target as HTMLElement
  const arrow = e.key.startsWith('Arrow')
  const rows = [...e.currentTarget.querySelectorAll<HTMLElement>(ROW)]
  const row = t.closest('.instrument-entry')?.querySelector<HTMLElement>(ROW)
  let to: HTMLElement | undefined
  const tabs = [...e.currentTarget.querySelectorAll<HTMLElement>(TAB)]
  const onTab = t.matches(TAB)
  const turn = (by: number) => {
    const active = tabs.findIndex((a) => a.matches('.active'))
    to = tabs[(active + by + tabs.length) % tabs.length]
    // the tab first: a list with rows takes the focus from it as it opens
    to.focus()
    to.click()
  }
  if (e.key === 'Tab' && (onTab || t.matches(ROW))) {
    // the dialog's own Tab would move on from here
    e.stopPropagation()
    e.preventDefault()
    return turn(e.shiftKey ? -1 : 1)
  }
  if (row && arrow)
    to =
      rowBeside(row, rows, e.key) ??
      (e.key === 'ArrowUp'
        ? (e.currentTarget.querySelector<HTMLElement>(TOOL) ?? undefined)
        : undefined)
  else if (row && e.key === 'Home') to = rows[0]
  else if (row && e.key === 'End') to = rows.at(-1)
  else if (t.matches(ROW) && e.key === ' ') {
    if (!e.repeat)
      row?.parentElement
        ?.querySelector<HTMLButtonElement>('button.preview')
        ?.click()
  } else if (
    (onTab || t.matches('.library-tools button')) &&
    e.key === 'ArrowDown'
  )
    to = rows.find((r) => r.matches('.current > a')) ?? rows[0]
  else if (onTab && (e.key === 'ArrowLeft' || e.key === 'ArrowRight'))
    return turn(e.key === 'ArrowRight' ? 1 : -1)
  else return
  // at an edge nothing moves, the list included
  e.preventDefault()
  to?.focus()
}

// a list opens on what is playing, else on its first row, so the arrows work at once
export const useFocusCurrentRow = (root: RefObject<HTMLElement | null>) => {
  // biome-ignore lint/correctness/useExhaustiveDependencies: once, on opening
  useLayoutEffect(() => {
    const row =
      root.current?.querySelector<HTMLElement>('.current > a') ??
      root.current?.querySelector<HTMLElement>(ROW)
    row?.focus()
  }, [])
}
