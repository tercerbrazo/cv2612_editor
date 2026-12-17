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
