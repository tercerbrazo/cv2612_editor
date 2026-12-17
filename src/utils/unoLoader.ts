// Loads the programmer sketch onto the Uno through the Uno's own bootloader (optiboot,
// stk500v1 at UNO_BOOT_BAUD), so preparing the programmer needs nothing but this page.
import { PAGE, Stk500 } from './ispFlasher.ts'

const UNO_SIGNATURE = '1e950f' // ATmega328P
// optiboot leaves after ~1 s without traffic: sync attempts start right after the reset
const SYNC_TRIES = 25
const SYNC_WAIT_MS = 60

type Progress = (phase: string, done: number, total: number) => void

export interface UnoPort {
  readable: ReadableStream<Uint8Array> | null
  writable: WritableStream<Uint8Array> | null
  setSignals(signals: {
    dataTerminalReady?: boolean
    requestToSend?: boolean
  }): Promise<void>
}

export async function flashUno(
  port: UnoPort,
  mem: Uint8Array,
  onProgress: Progress,
): Promise<{ pages: number }> {
  let len = mem.length
  while (len > 0 && mem[len - 1] === 0xff) len--
  if (len === 0) throw new Error('the Uno sketch is empty')
  const stk = new Stk500(port)
  try {
    onProgress('reset', 0, 1)
    await stk.pulseReset()
    if (!(await stk.syncFast(SYNC_TRIES, SYNC_WAIT_MS)))
      throw new Error(
        "the Uno's bootloader did not answer: check the USB cable, close other apps using the port, try again",
      )
    const sig = await stk.readSignature()
    if (sig !== UNO_SIGNATURE)
      throw new Error(`that board is not an Uno (signature 0x${sig})`)
    const pages: number[] = []
    for (let a = 0; a < len; a += PAGE) pages.push(a)
    for (let i = 0; i < pages.length; i++) {
      const page = Array.from(mem.slice(pages[i], pages[i] + PAGE))
      while (page.length < PAGE) page.push(0xff)
      await stk.progFlashPage(pages[i] >> 1, page)
      onProgress('Uno flash', i + 1, pages.length)
    }
    let bad = 0
    for (let i = 0; i < pages.length; i++) {
      const got = await stk.readFlashPage(pages[i] >> 1, PAGE)
      if (
        got.some(
          (b, k) => b !== (pages[i] + k < len ? mem[pages[i] + k] : 0xff),
        )
      )
        bad++
      onProgress('Uno verify', i + 1, pages.length)
    }
    if (bad)
      throw new Error(
        `the Uno sketch did not verify (${bad} pages): load it again`,
      )
    await stk.leaveProgmode() // optiboot jumps to the sketch
    return { pages: pages.length }
  } finally {
    await stk.close()
  }
}
