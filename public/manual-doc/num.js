// The page's one number format: es-AR decimal comma, no thousands dot ("1234,5").
const FORMATS = new Map()
export function num(x, digits = 0) {
  if (!FORMATS.has(digits))
    FORMATS.set(digits, new Intl.NumberFormat('es-AR', { minimumFractionDigits: digits, maximumFractionDigits: digits, useGrouping: false }))
  return FORMATS.get(digits).format(x)
}
// a frequency ratio as the page writes it: ×2, ×0,5
export const ratio = (r) => '×' + num(r, Number.isInteger(r) ? 0 : 1)
// the chip's MUL register: 0 is ×0,5
export const mulRatio = (raw) => ratio(raw === 0 ? 0.5 : raw)
