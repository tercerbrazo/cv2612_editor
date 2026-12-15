// factory checklist ("Unit test"); the evaluators live in checklist.ts
import React, { useEffect, useRef, useState } from 'react'
import {
  describeQuiet,
  describeSweep,
  evalNoteChange,
  evalQuiet,
  evalSweep,
  formatReport,
  type StepReport,
} from './checklist'
import { noteOff, noteOn, TEST_NOTE_DEFAULT } from './stimuli'
// unified checklist sample: CV lines carry everything, MOD lines have no
// pitch/note info (null) — evaluators degrade gracefully without DBG_CV
export type ChkSample = {
  ax: number
  ay: number
  az: number
  k: number
  pitchRaw: number | null
  note: number | null
}

export type ChkSubscribe = (fn: (s: ChkSample) => void) => () => void

type StepDef = {
  name: string
  instruction: string
  prepMs: number
  durMs: number
  kind: 'quiet' | 'sweep' | 'note'
  axis?: (s: ChkSample) => number
  collapseCheck?: boolean
}

const STEPS: StepDef[] = [
  {
    name: 'Rest',
    instruction:
      'Leave everything at rest (trimmers, knob and cables untouched)',
    prepMs: 2000,
    durMs: 5000,
    kind: 'quiet',
  },
  {
    name: 'Trimmer X',
    instruction: 'Turn trimmer X end to end, back and forth',
    prepMs: 3000,
    durMs: 8000,
    kind: 'sweep',
    axis: (s) => s.ax,
    collapseCheck: true,
  },
  {
    name: 'Trimmer Y',
    instruction: 'Turn trimmer Y end to end, back and forth',
    prepMs: 3000,
    durMs: 8000,
    kind: 'sweep',
    axis: (s) => s.ay,
    collapseCheck: true,
  },
  {
    name: 'Trimmer Z',
    instruction: 'Turn trimmer Z end to end, back and forth',
    prepMs: 3000,
    durMs: 8000,
    kind: 'sweep',
    axis: (s) => s.az,
    collapseCheck: true,
  },
  {
    name: 'PATCH knob K',
    instruction: 'Turn the PATCH knob end to end, back and forth',
    prepMs: 3000,
    durMs: 8000,
    kind: 'sweep',
    axis: (s) => s.k,
    collapseCheck: false,
  },
  {
    name: 'MIDI note',
    instruction: 'Press "Send note" and wait for the echo in the telemetry',
    prepMs: 0,
    durMs: 5000,
    kind: 'note',
  },
]

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms))

export const ChecklistPanel = ({
  subscribe,
  getLatestNote,
  serialConnected,
}: {
  subscribe: ChkSubscribe
  getLatestNote: () => number | null
  serialConnected: boolean
}) => {
  const [idx, setIdx] = useState(-1) // -1 idle, 0..N-1 running, N report
  const [phase, setPhase] = useState<'prep' | 'collect' | 'wait'>('prep')
  const [remaining, setRemaining] = useState(0)
  const [results, setResults] = useState<StepReport[]>([])
  const [copied, setCopied] = useState(false)
  const [copyFailed, setCopyFailed] = useState(false)
  const runIdRef = useRef(0)
  const noteClickRef = useRef<(() => void) | null>(null)

  // abort any running sequence on unmount
  useEffect(
    () => () => {
      runIdRef.current++
    },
    [],
  )

  const countdown = async (ms: number, alive: () => boolean) => {
    const t0 = performance.now()
    for (;;) {
      const left = ms - (performance.now() - t0)
      if (left <= 0 || !alive()) break
      setRemaining(Math.ceil(left / 1000))
      await sleep(100)
    }
    setRemaining(0)
  }

  const runTimedStep = async (
    step: StepDef,
    alive: () => boolean,
  ): Promise<StepReport> => {
    setPhase('prep')
    await countdown(step.prepMs, alive)
    const collected: ChkSample[] = []
    const unsub = subscribe((s) => collected.push(s))
    setPhase('collect')
    await countdown(step.durMs, alive)
    unsub()
    if (step.kind === 'quiet') {
      const r = evalQuiet(collected)
      return { name: step.name, pass: r.pass, detail: describeQuiet(r) }
    }
    const axis = step.axis as (s: ChkSample) => number
    const r = evalSweep(collected.map(axis), step.collapseCheck)
    return { name: step.name, pass: r.pass, detail: describeSweep(r) }
  }

  const runNoteStep = async (
    step: StepDef,
    alive: () => boolean,
  ): Promise<StepReport> => {
    // wait for the user to fire the note
    setPhase('wait')
    let clicked = false
    noteClickRef.current = () => {
      clicked = true
    }
    while (alive() && !clicked) await sleep(100)
    noteClickRef.current = null
    if (!alive()) return { name: step.name, pass: false, detail: 'cancelled' }

    const base = getLatestNote()
    // pick a test note that differs from whatever N: shows right now
    const testNote = base === TEST_NOTE_DEFAULT ? 69 : TEST_NOTE_DEFAULT
    const notes: number[] = base !== null ? [base] : []
    const unsub = subscribe((s) => {
      if (s.note !== null) notes.push(s.note)
    })
    noteOn(testNote)
    setPhase('collect')
    const t0 = performance.now()
    let r = evalNoteChange(notes)
    while (alive() && !r.pass && performance.now() - t0 < step.durMs) {
      setRemaining(Math.ceil((step.durMs - (performance.now() - t0)) / 1000))
      await sleep(100)
      r = evalNoteChange(notes)
    }
    setRemaining(0)
    noteOff(testNote)
    unsub()
    const detail = r.pass
      ? `N ${r.from} → ${r.to} (test note ${testNote})`
      : r.from === null
        ? 'no note telemetry; requires DBG_CV enabled'
        : `N stayed at ${r.from}; the note did not reach the module`
    return { name: step.name, pass: r.pass, detail }
  }

  const start = async () => {
    const run = ++runIdRef.current
    const alive = () => runIdRef.current === run
    setResults([])
    setCopied(false)
    const acc: StepReport[] = []
    for (let i = 0; i < STEPS.length; i++) {
      if (!alive()) return
      setIdx(i)
      const step = STEPS[i]
      const r =
        step.kind === 'note'
          ? await runNoteStep(step, alive)
          : await runTimedStep(step, alive)
      if (!alive()) return
      acc.push(r)
      setResults([...acc])
    }
    setIdx(STEPS.length)
  }

  const cancel = () => {
    runIdRef.current++
    setIdx(-1)
    setResults([])
  }

  const copyReport = () => {
    navigator.clipboard
      .writeText(formatReport(results))
      .then(() => {
        setCopied(true)
        setTimeout(() => setCopied(false), 1500)
      })
      // clipboard blocked: show the report as text to copy by hand
      .catch(() => setCopyFailed(true))
  }

  const running = idx >= 0 && idx < STEPS.length
  const reportReady = idx === STEPS.length
  const failed = results.filter((r) => !r.pass).length

  return (
    <div className="checklist">
      <h5>Unit test</h5>
      {idx === -1 && (
        <div className="row-btns">
          <button type="button" onClick={start}>
            ▶ Start test
          </button>
          {!serialConnected && (
            <span className="out-hint">
              connect the serial first; without telemetry everything fails
            </span>
          )}
        </div>
      )}
      {(running || reportReady) && (
        <ol className="steps">
          {STEPS.map((st, i) => {
            const r = results[i]
            const isCurrent = running && i === idx
            const cls = r
              ? r.pass
                ? 'done pass'
                : 'done fail'
              : isCurrent
                ? 'current'
                : 'pending'
            return (
              <li key={st.name} className={cls}>
                <span className="st">
                  {r ? (r.pass ? '✅' : '❌') : isCurrent ? '▶' : '·'}
                </span>
                <span className="name">{st.name}</span>
                {isCurrent && (
                  <span className="instruction">{st.instruction}</span>
                )}
                {isCurrent && phase === 'prep' && (
                  <span className="count">get ready… {remaining}s</span>
                )}
                {isCurrent && phase === 'collect' && (
                  <span className="count">measuring… {remaining}s</span>
                )}
                {isCurrent && phase === 'wait' && (
                  <button
                    type="button"
                    onClick={() => noteClickRef.current?.()}
                  >
                    ▶ Send note
                  </button>
                )}
                {r && <span className="detail">{r.detail}</span>}
              </li>
            )
          })}
        </ol>
      )}
      {running && (
        <div className="row-btns">
          <button type="button" onClick={cancel}>
            ✕ Cancel
          </button>
        </div>
      )}
      {reportReady && (
        <div className="row-btns">
          <span className={failed === 0 ? 'verdict pass' : 'verdict fail'}>
            {failed === 0
              ? `PASS: ${results.length}/${results.length} steps OK`
              : `FAIL: ${failed} of ${results.length} steps failed`}
          </span>
          <button type="button" onClick={copyReport}>
            {copied ? '✓ copied' : 'Copy report'}
          </button>
          <button type="button" onClick={start}>
            ↻ Repeat test
          </button>
        </div>
      )}
      {reportReady && copyFailed && (
        <textarea
          className="report-fallback"
          readOnly
          value={formatReport(results)}
          onFocus={(e) => e.target.select()}
        />
      )}
    </div>
  )
}
