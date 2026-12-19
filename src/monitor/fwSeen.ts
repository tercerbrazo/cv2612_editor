import { proxy } from 'valtio'

// the version the Monitor last read from the module's telemetry
export const fwSeen = proxy<{ version: string | null }>({ version: null })
