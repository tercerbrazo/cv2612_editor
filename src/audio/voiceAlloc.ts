// The preview's voices as the module steals them: a free channel first, else the oldest held note's.
// held maps note -> channel in note-on order, so its first entry is the oldest.
export function allocateVoice(
  held: Map<number, number>,
  note: number,
  voices: number,
): number {
  const again = held.get(note)
  held.delete(note)
  if (again !== undefined) return again
  const busy = new Set(held.values())
  const free = [...Array(voices).keys()].find((c) => !busy.has(c))
  if (free !== undefined) return free
  const [oldest, ch] = held.entries().next().value as [number, number]
  held.delete(oldest)
  return ch
}
