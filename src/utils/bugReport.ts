// the in-editor bug report: a Netlify form, so nobody needs an account to send one
export const EDITOR_REPO = 'https://github.com/tercerbrazo/cv2612_editor'
export const FIRMWARE_REPO = 'https://github.com/tercerbrazo/cv2612_fw'
export const BUG_FORM_NAME = 'bug-report'
export const BUG_HONEYPOT = 'bot-field'
export const BUG_FIELDS = [
  'what',
  'steps',
  'firmware',
  'editor',
  'contact',
] as const
export type BugReport = Record<(typeof BUG_FIELDS)[number], string>
// the editor opens the form on load at /?bug (the release notes link there)
export const BUG_QUERY = 'bug'
export const BUG_LINK = `/?${BUG_QUERY}`

export const bugReportBody = (report: BugReport): string =>
  new URLSearchParams({
    'form-name': BUG_FORM_NAME,
    [BUG_HONEYPOT]: '',
    ...report,
  }).toString()

export const sendBugReport = async (report: BugReport): Promise<void> => {
  const res = await fetch('/', {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: bugReportBody(report),
  })
  if (!res.ok) throw new Error(`the server answered ${res.status}`)
}
