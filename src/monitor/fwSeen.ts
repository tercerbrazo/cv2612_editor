import { proxy } from 'valtio'

// what the Monitor last read from the module's telemetry; variant null: no 'I' frame (older firmware)
export const fwSeen = proxy<{ version: string | null; variant: string | null }>(
  {
    version: null,
    variant: null,
  },
)
