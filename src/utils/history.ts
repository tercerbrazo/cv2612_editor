// Undo/redo over whole snapshots: each step keeps the document as it was before the edit.
export const HISTORY_DEPTH = 100

type Step<T> = { doc: T; label: string; key: string; gesture: number }

export class History<T> {
  private past: Step<T>[] = []
  private future: Step<T>[] = []
  // false once an undo or redo came between: the top step is then closed
  private open = false

  constructor(readonly depth = HISTORY_DEPTH) {}

  // `before` is the document before the edit; the same key in the same gesture (a drag) joins the last step
  record(before: T, label: string, key: string, gesture: number): void {
    this.future = []
    const top = this.past.at(-1)
    const joins = this.open && top && top.key === key && top.gesture === gesture
    this.open = true
    if (joins) return
    this.past.push({ doc: before, label, key, gesture })
    if (this.past.length > this.depth) this.past.shift()
  }

  undo(current: T): { doc: T; label: string } | null {
    this.open = false
    const step = this.past.pop()
    if (!step) return null
    this.future.push({ ...step, doc: current })
    return { doc: step.doc, label: step.label }
  }

  redo(current: T): { doc: T; label: string } | null {
    this.open = false
    const step = this.future.pop()
    if (!step) return null
    this.past.push({ ...step, doc: current })
    return { doc: step.doc, label: step.label }
  }

  clear(): void {
    this.open = false
    this.past = []
    this.future = []
  }

  get undoCount(): number {
    return this.past.length
  }

  get redoCount(): number {
    return this.future.length
  }
}
