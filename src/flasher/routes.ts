export type Route = 'icsp' | 'midi'

export const ROUTE_LABEL: Record<Route, string> = { icsp: 'ICSP', midi: 'MIDI' }

// the primary button: the route it flashes over is in its name
export const flashLabel = (route: Route): string =>
  `Flash over ${ROUTE_LABEL[route]}`
