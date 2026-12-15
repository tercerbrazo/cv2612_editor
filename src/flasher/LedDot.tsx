import React from 'react'
import { THEME } from '../theme.gen'
import {
  BOOT_LED_DONE,
  BOOT_LED_ERROR,
  BOOT_LED_PAGE_ODD,
  BOOT_LED_WAITING,
} from '../utils/bootProtocol.gen'

// LED codes are R/G/B bits (bootloader/protocol.h BOOT_LED_*).
export const LED_NAME: Record<number, string> = {
  [BOOT_LED_WAITING]: 'blue',
  [BOOT_LED_PAGE_ODD]: 'cyan',
  [BOOT_LED_DONE]: 'green',
  [BOOT_LED_ERROR]: 'red',
}
// pure blue is unreadable on the dark panel: lift it
const ledCss = (code: number) =>
  code === BOOT_LED_WAITING
    ? THEME.ledBlue
    : `rgb(${code & 4 ? 255 : 0}, ${code & 2 ? 210 : 0}, ${code & 1 ? 255 : 0})`

export default function LedDot({ code }: { code: number }) {
  const c = ledCss(code)
  return (
    <span
      className="led-dot"
      style={{ background: c, boxShadow: `0 0 8px ${c}` }}
      title={LED_NAME[code]}
    />
  )
}

export function LedLegend() {
  const item = (codes: number[], text: string) => (
    <span className="led-item" key={text}>
      {codes.map((c) => (
        <LedDot key={c} code={c} />
      ))}
      {text}
    </span>
  )
  return (
    <>
      {item([BOOT_LED_WAITING], 'waiting')}
      {item([BOOT_LED_PAGE_ODD, BOOT_LED_WAITING], 'writing')}
      {item([BOOT_LED_DONE], 'done')}
      {item([BOOT_LED_ERROR], 'flash again')}
    </>
  )
}
