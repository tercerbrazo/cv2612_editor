// Web Serial access to the bridge/programmer Uno, shared by Monitor and Programmer.

// minimal WebSerial typings (not in the project's TS lib set)
export type SerialPortLike = {
  readable: ReadableStream<Uint8Array> | null
  writable: WritableStream<Uint8Array> | null
  open: (options: { baudRate: number }) => Promise<void>
  close: () => Promise<void>
  setSignals: (signals: {
    dataTerminalReady?: boolean
    requestToSend?: boolean
  }) => Promise<void>
  getInfo?: () => { usbVendorId?: number; usbProductId?: number }
}
type SerialLike = {
  requestPort: (options?: {
    filters: { usbVendorId: number }[]
  }) => Promise<SerialPortLike>
  getPorts: () => Promise<SerialPortLike[]>
}

export const getSerial = (): SerialLike | undefined =>
  (navigator as unknown as { serial?: SerialLike }).serial

// USB vendor ids of the bridge/programmer Uno — used to pick it out of other
// serial devices on the bus. Arduino Srl 0x2a03, genuine 0x2341, CH340 clones
// 0x1a86 (these enumerate as ttyUSB, not ttyACM; Web Serial opens both).
const BRIDGE_USB_VENDORS = [0x2a03, 0x2341, 0x1a86]
export const BRIDGE_BAUD = 38400

// reuse the single paired port (skip the picker), else prompt
// the Uno's own bootloader (optiboot) listens at this rate for a second after a reset
export const UNO_BOOT_BAUD = 115200

export async function openBridgePort(
  baudRate = BRIDGE_BAUD,
): Promise<SerialPortLike> {
  const serial = getSerial()
  if (!serial) throw new Error('Web Serial not supported')
  const granted = await serial.getPorts()
  console.log('[serial] openBridgePort: granted ports =', granted.length)
  // pick the bridge Uno by USB id, never granted[0] blindly: other ACM
  // devices on the bus (e.g. a Pico) would be read as the bridge and throw
  const bridge = granted.find((gp) => {
    const info = gp.getInfo?.()
    return info && BRIDGE_USB_VENDORS.includes(info.usbVendorId as number)
  })
  if (bridge) console.log('[serial] matched bridge by USB vendor id')
  const p =
    bridge ??
    (await serial.requestPort({
      filters: BRIDGE_USB_VENDORS.map((usbVendorId) => ({ usbVendorId })),
    }))
  // reuse an already-open port (a fast reconnect can race the previous close)
  if (!p.readable) {
    console.log(`[serial] opening port @${baudRate}`)
    // start reading immediately, default buffer: the demux resyncs past the
    // reset-boot garbage on its own frame headers
    await p.open({ baudRate })
  } else {
    console.log('[serial] reusing an already-open port')
  }
  return p
}

// One owner of the Uno at a time: the Monitor (telemetry) or the Programmer
// (ICSP). Both tabs can be mounted together, the port cannot be shared.
type BridgeOwner = 'monitor' | 'programmer'
let owner: BridgeOwner | null = null
const listeners = new Set<() => void>()

export const bridgeOwner = (): BridgeOwner | null => owner

export function claimBridge(who: BridgeOwner): boolean {
  if (owner && owner !== who) return false
  owner = who
  for (const l of listeners) l()
  return true
}

export function releaseBridge(who: BridgeOwner): void {
  if (owner !== who) return
  owner = null
  for (const l of listeners) l()
}

export function onBridgeChange(listener: () => void): () => void {
  listeners.add(listener)
  return () => listeners.delete(listener)
}
