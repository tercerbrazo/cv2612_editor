// Saves this editor cannot read, kept aside until the user downloads or dismisses them. The first
// stays byte for byte under lastState.unreadable; any later one joins lastState.unreadable.more.
import { proxy } from 'valtio'
import { readItem, removeItem, STORAGE_KEY, writeItem } from './storage.ts'

const readMore = (): string[] => {
  const raw = readItem(STORAGE_KEY.lastStateUnreadableMore)
  try {
    const v: unknown = JSON.parse(raw ?? '[]')
    if (Array.isArray(v) && v.every((x) => typeof x === 'string')) return v
  } catch {
    // not ours: kept as one more save
  }
  return raw === null ? [] : [raw]
}

const readKept = (): string[] => {
  const first = readItem(STORAGE_KEY.lastStateUnreadable)
  return first === null ? readMore() : [first, ...readMore()]
}

export const rescue = proxy<{ saves: string[] }>({ saves: readKept() })

// false when the browser would not store it: the save it came from must then stay where it is
export const keepUnreadable = (raw: string): boolean => {
  const kept = readKept()
  if (kept.includes(raw)) return true
  const ok =
    kept.length === 0
      ? writeItem(STORAGE_KEY.lastStateUnreadable, raw)
      : writeItem(
          STORAGE_KEY.lastStateUnreadableMore,
          JSON.stringify([...kept.slice(1), raw]),
        )
  rescue.saves = readKept()
  return ok
}

export const dropUnreadable = () => {
  removeItem(STORAGE_KEY.lastStateUnreadable)
  removeItem(STORAGE_KEY.lastStateUnreadableMore)
  rescue.saves = readKept()
}
