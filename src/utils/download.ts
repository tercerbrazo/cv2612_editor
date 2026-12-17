export function downloadBlob(blob: Blob, filename: string) {
  const url = URL.createObjectURL(blob)
  const a = document.createElement('a')
  a.href = url
  a.download = filename
  a.click()
  URL.revokeObjectURL(url)
}

// a name every OS accepts as a file name: no path separators, reserved or control characters
export const fileName = (name: string, fallback: string): string =>
  [...name]
    .map((c) =>
      c < ' ' || c === '\u007f' || '\\/:*?"<>|'.includes(c) ? '-' : c,
    )
    .join('')
    .replace(/[. ]+$/, '')
    .trim() || fallback

// YYYY-MM-DD in the user's time zone, for file names (toISOString is UTC: a day off at night)
export const localDate = (d = new Date()): string =>
  [d.getFullYear(), d.getMonth() + 1, d.getDate()]
    .map((n, i) => String(n).padStart(i ? 2 : 4, '0'))
    .join('-')
