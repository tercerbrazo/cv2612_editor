import { fileDtToChip } from '../audio/ym2612.js'

// what the number means musically; the value sent to the module is unchanged
export const displayParam = (id: Param, value: number): string => {
  switch (id) {
    case 'mul':
      return value === 0 ? '×0.5' : `×${value}`
    case 'det': {
      // sign-magnitude on the chip: 0..3 = +0..+3, 4..7 = −0..−3
      const reg = fileDtToChip(value)
      const cents = reg < 4 ? reg : -(reg - 4)
      return cents > 0 ? `+${cents}` : cents < 0 ? `−${-cents}` : '0'
    }
    default:
      return `${value}`
  }
}
