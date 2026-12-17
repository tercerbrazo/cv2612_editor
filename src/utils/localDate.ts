// the user's calendar, not UTC: an ISO string names the wrong day near midnight
const pad = (n: number) => String(n).padStart(2, '0')

export const localDate = (d: Date): string =>
  `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`

export const localDateTime = (d: Date): string =>
  `${localDate(d)} ${pad(d.getHours())}:${pad(d.getMinutes())}`
