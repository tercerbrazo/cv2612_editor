import React from 'react'
import type { Snapshot } from 'valtio'
import { categoryOf } from './context'
import { groupByCategory, YOUR_INSTRUMENTS } from './utils/categories'

// every instrument <select>: the factory by category as in the library, yours last
export const librarySelectGroups = (
  entries: readonly Snapshot<LibraryEntry>[],
): { label: string | null; entries: Snapshot<LibraryEntry>[] }[] => {
  const byName = [...entries].sort((a, b) => a.name.localeCompare(b.name))
  const yours = byName.filter((e) => !e.system)
  return [
    ...groupByCategory(
      byName.filter((e) => e.system),
      categoryOf,
    ).map((g) => ({ label: g.category, entries: g.entries })),
    ...(yours.length ? [{ label: YOUR_INSTRUMENTS, entries: yours }] : []),
  ]
}

export const InstrumentOptions = ({
  entries,
  nameOf = (e) => e.name,
}: {
  entries: readonly Snapshot<LibraryEntry>[]
  nameOf?: (e: Snapshot<LibraryEntry>) => string
}): React.ReactNode =>
  librarySelectGroups(entries).map(({ label, entries }) => {
    const options = entries.map((e) => (
      <option key={e.id} value={e.id}>
        {nameOf(e)}
      </option>
    ))
    return label ? (
      <optgroup key={label} label={label}>
        {options}
      </optgroup>
    ) : (
      options
    )
  })
