import React, { useLayoutEffect, useRef } from 'react'
import { usePopupEscape } from './escape'
import { useFwTarget } from './fwTargetStore'
import { Dialog } from './modal'
import { bugIssueUrl, INSTAGRAM } from './utils/bugReport'
import { VERSION } from './utils/version.gen'

export const BugReportDialog = ({ onClose }: { onClose: () => void }) => {
  const firmware = useFwTarget().version
  const box = useRef<HTMLDivElement | null>(null)
  usePopupEscape(onClose)
  // opens with no action focused: the dialog would mark its first link, Instagram
  useLayoutEffect(() => box.current?.focus(), [])
  return (
    <Dialog className="bug-report" boxRef={box} label="Report a bug">
      <h2>Report a bug</h2>
      <p>
        Describe the problem in a GitHub issue, so we can track it and reply to
        you there.
      </p>
      <p className="aside">
        No GitHub account?{' '}
        <a href={INSTAGRAM} target="_blank" rel="noopener">
          Message us on Instagram
        </a>
      </p>
      <footer>
        <button type="button" onClick={onClose}>
          Cancel
        </button>
        <a
          className="primary"
          href={bugIssueUrl({ firmware, editor: VERSION })}
          target="_blank"
          rel="noopener"
        >
          Report
        </a>
      </footer>
    </Dialog>
  )
}
