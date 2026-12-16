// The page's one number format: es-AR decimal comma, no thousands dot ("1234,5").
const FORMATS = new Map()
export function num(x, digits = 0) {
  if (!FORMATS.has(digits))
    FORMATS.set(digits, new Intl.NumberFormat('es-AR', { minimumFractionDigits: digits, maximumFractionDigits: digits, useGrouping: false }))
  return FORMATS.get(digits).format(x)
}
