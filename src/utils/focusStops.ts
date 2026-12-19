// the stop Tab moves to among n; from outside (-1) it enters at the start, Shift+Tab at the end
export const nextStop = (n: number, at: number, back: boolean): number => {
  if (n === 0) return -1
  if (at < 0) return back ? n - 1 : 0
  return (at + (back ? n - 1 : 1)) % n
}
