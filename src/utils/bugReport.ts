// the editor's «Report a bug»: the repo's issue form with the versions filled in, or a message on Instagram
export const EDITOR_REPO = 'https://github.com/tercerbrazo/cv2612_editor'
export const FIRMWARE_REPO = 'https://github.com/tercerbrazo/cv2612_fw'
// for who has no GitHub account: ig.me/m opens a message to the account, not its profile
export const INSTAGRAM = 'https://ig.me/m/tercerbrazoestudio'
export const BUG_TEMPLATE = 'bug.yml'
// the editor opens the dialog on load at /?bug (the release notes link there)
export const BUG_QUERY = 'bug'
export const BUG_LINK = `/?${BUG_QUERY}`

// GitHub fills each field from the query by its id in .github/ISSUE_TEMPLATE/bug.yml
export const bugIssueUrl = (versions: {
  firmware: string
  editor: string
}): string =>
  `${EDITOR_REPO}/issues/new?${new URLSearchParams({ template: BUG_TEMPLATE, ...versions })}`
