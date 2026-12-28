// the public issue form (.github/ISSUE_TEMPLATE/bug.yml); the query prefills its fields by id
export const BUG_FORM =
  'https://github.com/tercerbrazo/cv2612_editor/issues/new?template=bug.yml'
export const BUG_PREFILL = ['firmware', 'editor'] as const

export const bugReportUrl = (
  fields: Record<(typeof BUG_PREFILL)[number], string>,
): string => `${BUG_FORM}&${new URLSearchParams(fields)}`
