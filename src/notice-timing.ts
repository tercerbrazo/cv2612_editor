// how long a toast stays: long enough to read, longer for an error or an Undo to reach
export const toastMs = (text: string, act: boolean): number =>
  Math.max(act ? 10000 : 5000, text.length * 60)
