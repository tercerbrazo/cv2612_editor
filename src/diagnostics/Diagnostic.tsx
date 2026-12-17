import React, { useEffect, useRef, useState } from 'react'
import { errorText } from '../utils/errorText'
import type { Budget, Verdict } from './verdict'
import './diagnostics.sass'

// One check's run: a single job at a time, cancellable, its progress line and its failure.
export function useDiagnosticRun() {
  const [progress, setProgress] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)
  const abort = useRef<AbortController | null>(null)
  useEffect(() => () => abort.current?.abort(), [])
  const start = async (
    job: (p: (t: string) => void, s: AbortSignal) => Promise<void>,
  ) => {
    if (abort.current) return
    const ctl = new AbortController()
    abort.current = ctl
    setError(null)
    setProgress('Starting…')
    try {
      await job(setProgress, ctl.signal)
    } catch (e) {
      setError(ctl.signal.aborted ? 'Cancelled.' : errorText(e))
    } finally {
      abort.current = null
      setProgress(null)
    }
  }
  return {
    running: progress !== null,
    progress,
    error,
    start,
    cancel: () => abort.current?.abort(),
  }
}

export type DiagnosticRun = ReturnType<typeof useDiagnosticRun>

export function RunStatus({ run }: { run: DiagnosticRun }) {
  if (run.running)
    return (
      <div className="status busy" role="status">
        {run.progress}{' '}
        <button type="button" className="plain" onClick={run.cancel}>
          Cancel
        </button>
      </div>
    )
  return run.error ? (
    <div className="status error" role="alert">
      {run.error}
    </div>
  ) : null
}

// What every check ends with: the verdict, the numbers behind it, and what to do.
export function VerdictCard({
  verdict,
  budget,
  budgetNote,
  details,
  children,
}: {
  verdict: Verdict
  budget?: Budget
  // what the comparison already removes exactly, so it is not in the budget
  budgetNote?: string
  // shown under Details, before the evidence
  details?: React.ReactNode
  // the remedy controls
  children?: React.ReactNode
}) {
  const actions = verdict.ok ? null : children
  return (
    <section
      className={`verdict ${verdict.ok ? 'ok' : 'problem'}`}
      aria-live="polite"
    >
      <h4 data-kind={verdict.kind}>
        <span aria-hidden>{verdict.ok ? '✓' : '!'}</span> {verdict.title}
      </h4>
      {!verdict.ok && (
        <p className="cause">
          {verdict.cause} {verdict.todo.length > 0 && 'Try in order:'}
        </p>
      )}
      {actions}
      {!verdict.ok && !children && verdict.todo.length > 0 && (
        <ol className="todo">
          {verdict.todo.map((t) => (
            <li key={t}>{t}</li>
          ))}
        </ol>
      )}
      <details className="verdict-details">
        <summary>Details</summary>
        {details}
        <ul className="evidence">
          {verdict.evidence.map((e) => (
            <li key={e}>{e}</li>
          ))}
        </ul>
        {children && verdict.todo.length > 0 && (
          <ol className="todo">
            {verdict.todo.map((t) => (
              <li key={t}>{t}</li>
            ))}
          </ol>
        )}
        {budget && (
          <p className="budget">
            Expected error ±{budget.reduce((s, b) => s + b.cents, 0).toFixed(1)}{' '}
            c:{' '}
            {budget.map((b) => `${b.label} ${b.cents.toFixed(1)}`).join(', ')}.
            {budgetNote && ` ${budgetNote}.`}
          </p>
        )}
        {verdict.ok && children}
      </details>
    </section>
  )
}
