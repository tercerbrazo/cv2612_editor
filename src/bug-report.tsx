import React, { useState } from 'react'
import { usePopupEscape } from './escape'
import { useFwTarget } from './fwTargetStore'
import { Dialog } from './modal'
import { type BugReport, sendBugReport } from './utils/bugReport'
import { errorText } from './utils/errorText'
import { VERSION } from './utils/version.gen'

type Status =
  | { kind: 'editing' }
  | { kind: 'sending' }
  | { kind: 'sent' }
  | { kind: 'failed'; error: string }

export const BugReportDialog = ({ onClose }: { onClose: () => void }) => {
  const target = useFwTarget()
  const [report, setReport] = useState<BugReport>({
    what: '',
    steps: '',
    firmware: target.version,
    editor: VERSION,
    contact: '',
  })
  const [status, setStatus] = useState<Status>({ kind: 'editing' })
  usePopupEscape(onClose)
  const field =
    (name: keyof BugReport) =>
    (ev: React.ChangeEvent<HTMLInputElement | HTMLTextAreaElement>) =>
      setReport({ ...report, [name]: ev.target.value })
  const send = async (ev: React.FormEvent) => {
    ev.preventDefault()
    setStatus({ kind: 'sending' })
    try {
      await sendBugReport(report)
      setStatus({ kind: 'sent' })
    } catch (e) {
      setStatus({ kind: 'failed', error: errorText(e) })
    }
  }
  return (
    <Dialog className="modal-content bug-report" label="Report a bug">
      <h2>Report a bug</h2>
      {status.kind === 'sent' ? (
        <>
          <p role="status">Sent, thanks. We read every report.</p>
          <div className="actions">
            <button
              type="button"
              className="card-action primary"
              onClick={onClose}
            >
              Close
            </button>
          </div>
        </>
      ) : (
        <form onSubmit={send}>
          <label>
            What went wrong
            <textarea
              required
              rows={4}
              value={report.what}
              onChange={field('what')}
            />
          </label>
          <label>
            How to make it happen (optional)
            <textarea rows={3} value={report.steps} onChange={field('steps')} />
          </label>
          <div className="row">
            <label>
              Module firmware
              <input value={report.firmware} onChange={field('firmware')} />
            </label>
            <label>
              Editor
              <input value={report.editor} readOnly />
            </label>
          </div>
          <label>
            Email, if you want an answer (optional)
            <input
              type="email"
              value={report.contact}
              onChange={field('contact')}
            />
          </label>
          {status.kind === 'failed' && (
            <p role="alert">Not sent: {status.error}. Try again in a moment.</p>
          )}
          <div className="actions">
            <button type="button" className="card-action" onClick={onClose}>
              Cancel
            </button>
            <button
              type="submit"
              className="card-action primary"
              disabled={status.kind === 'sending'}
            >
              {status.kind === 'sending' ? 'Sending…' : 'Send'}
            </button>
          </div>
        </form>
      )}
    </Dialog>
  )
}
