// The page's one number format, no grouping: es-AR "1234,5", en-US "1234.5".
import { tr } from './lang.js'
const FORMATS = new Map()
export function num(x, digits = 0) {
  if (!FORMATS.has(digits))
    FORMATS.set(digits, new Intl.NumberFormat(tr('es-AR', 'en-US'), { minimumFractionDigits: digits, maximumFractionDigits: digits, useGrouping: false }))
  return FORMATS.get(digits).format(x)
}
// a frequency ratio as the page writes it: ×2, ×0,5 (×0.5)
export const ratio = (r) => '×' + num(r, Number.isInteger(r) ? 0 : 1)
// the chip's MUL register: 0 is ×0,5
export const mulRatio = (raw) => ratio(raw === 0 ? 0.5 : raw)
// "1, 2 y 3"
export const list = (items) => (items.length < 2 ? items.join('') : items.slice(0, -1).join(', ') + tr(' y ', ' and ') + items.at(-1))
