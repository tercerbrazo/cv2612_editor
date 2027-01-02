import { type RefObject, useEffect } from 'react'

// a popup that is open shuts on a press anywhere outside it and its button
export const useOutsidePress = (
  open: boolean,
  inside: RefObject<HTMLElement | null>[],
  close: () => void,
) => {
  // biome-ignore lint/correctness/useExhaustiveDependencies: the refs and the setter never change
  useEffect(() => {
    if (!open) return
    const onDown = (e: PointerEvent) => {
      const t = e.target as Node
      if (!inside.some((r) => r.current?.contains(t))) close()
    }
    document.addEventListener('pointerdown', onDown)
    return () => document.removeEventListener('pointerdown', onDown)
  }, [open])
}
