import React, { useEffect, useState } from 'react'
import { useSnapshot } from 'valtio'
import { sceneLetter, state } from '../context'
import { useMidiOutId } from '../flasher/MidiOutputSelect'
import Panel from '../flasher/Panel'
import MidiIO from '../midi-io'
import { sendCaptureRests } from '../monitor/stimuli'
import { lastSelected } from '../utils/lastCell'
import { TUNING_CENTER } from '../utils/settingsLimits.gen'
import { settingMessage } from '../utils/syncMessages'
import { listInputs, openInput } from './capture'
import { RunStatus, useDiagnosticRun, VerdictCard } from './Diagnostic'
import { type Pass, runPass } from './runTuning'
import TuningChart from './TuningChart'
import {
  BUDGET,
  classify,
  compareRuns,
  errorBudget,
  fitLine,
  fmtC,
  type NoteResult,
  type Remedy,
  soundVerdict,
  TEST_INSTRUMENT,
  type TuningVerdict,
  toResults,
  uniformPatch,
} from './tuning'

const REMEDY_LABEL: Record<Remedy, string> = {
  recalibrate: 'Recalibrate rests and measure again',
  'centre-tuning': 'Centre fine tuning and measure again',
}

// the module needs this long to capture its rests before the next note
const CAPTURE_SETTLE_MS = 500

type Measured = {
  pass: Pass
  results: NoteResult[]
  verdict: TuningVerdict
  clockDev: number
}

const measure = (pass: Pass): Measured => {
  const results = toResults(pass.readings)
  return {
    pass,
    results,
    verdict: classify(results, pass.capture, {
      transpose: state.settings.tr,
      tuning: state.settings.tu,
    }),
    clockDev: pass.capture.deliveredRate / pass.capture.sampleRate - 1,
  }
}

const meanResidual = (m: Measured) =>
  fitLine(m.results.filter((r) => r.residual !== null)).mean

export default function TuningCheck() {
  const snap = useSnapshot(state)
  const out = useMidiOutId() !== null
  const run = useDiagnosticRun()
  const [inputs, setInputs] = useState<MediaDeviceInfo[]>([])
  const [inputId, setInputId] = useState('')
  const [module, setModule] = useState<Measured | null>(null)
  const [change, setChange] = useState<string | null>(null)
  const [sound, setSound] = useState<{
    verdict: TuningVerdict
    results: NoteResult[]
  } | null>(null)
  const [restsReady, setRestsReady] = useState(false)

  useEffect(() => {
    if (!navigator.mediaDevices) return
    const refresh = () => void listInputs().then(setInputs)
    refresh()
    navigator.mediaDevices.addEventListener('devicechange', refresh)
    return () =>
      navigator.mediaDevices.removeEventListener('devicechange', refresh)
  }, [])

  const withInput = async <T,>(
    job: (i: Awaited<ReturnType<typeof openInput>>) => Promise<T>,
  ) => {
    const input = await openInput(inputId)
    setInputs(await listInputs())
    try {
      return await job(input)
    } finally {
      input.close()
    }
  }

  const checkModule = () =>
    run.start(async (progress, signal) => {
      setChange(null)
      setSound(null)
      const pass = await withInput((i) =>
        runPass(i, uniformPatch(TEST_INSTRUMENT), progress, signal),
      )
      setModule(measure(pass))
    })

  const remedy = (which: Remedy) =>
    run.start(async (progress, signal) => {
      if (!module) return
      const before = meanResidual(module)
      if (which === 'recalibrate') {
        progress('Capturing the rests…')
        sendCaptureRests()
        await MidiIO.whenIdle()
        await new Promise((r) => setTimeout(r, CAPTURE_SETTLE_MS))
        setRestsReady(false)
      } else {
        // the module may hold a value set on its panel: send centre even when the editor has it
        state.settings.tu = TUNING_CENTER
        MidiIO.sendCC(...settingMessage('tu', TUNING_CENTER))
        await MidiIO.whenIdle()
      }
      const pass = await withInput((i) =>
        runPass(i, uniformPatch(TEST_INSTRUMENT), progress, signal),
      )
      const after = measure(pass)
      setModule(after)
      setChange(compareRuns(before, meanResidual(after), which).text)
    })

  const sel = lastSelected(snap.selection)
  const checkSound = () =>
    run.start(async (progress, signal) => {
      if (!module || !sel) return
      const scene = state.patches[state.pid].scenes[sel.sid]
      const inst = scene.channels[sel.cid]
      const pass = await withInput((i) =>
        runPass(i, uniformPatch(inst, scene.lfo), progress, signal),
      )
      const results = toResults(pass.readings)
      setSound({
        results,
        verdict: soundVerdict(module.results, results, inst, scene.lfo),
      })
    })

  const verdict = module?.verdict
  return (
    <Panel id="tuning-check" title="Tuning check">
      <div className="diagnostic tuning-check">
        <p className="info">
          Plays C2 to C6 and A4 on the module and measures each note against A4
          = 440 Hz. Takes about 25 s: most of it is sending the test sound and
          putting yours back.
        </p>
        <div className="grid">
          <span className="label">Audio input</span>
          <div className="field">
            <select
              aria-label="Audio input"
              value={inputId}
              disabled={run.running}
              onChange={(e) => setInputId(e.target.value)}
            >
              <option value="">Default input</option>
              {inputs
                .filter((d) => d.deviceId && d.deviceId !== 'default')
                .map((d, k) => (
                  <option key={d.deviceId} value={d.deviceId}>
                    {d.label || `Input ${k + 1}`}
                  </option>
                ))}
            </select>
            <span className="info">
              OUT 1 into input 1 (OUT 2 into input 2 compares both)
            </span>
          </div>
          <span className="label">MIDI output</span>
          <div className="field info">
            {MidiIO.getMidiOutName() ?? 'none'}: picked at the top right
          </div>
          <span className="label">Before</span>
          <div className="field warn">
            Unplug V/OCT: anything patched there moves every note.
          </div>
        </div>
        <div className="actions">
          <button
            type="button"
            className="primary"
            disabled={!out || run.running}
            onClick={checkModule}
          >
            {module ? 'Measure again' : 'Check tuning'}
          </button>
          {!out && <span className="info">pick a MIDI output</span>}
        </div>
        <RunStatus run={run} />
        {module && verdict && (
          <>
            {change && (
              <p className="change" role="status">
                {change}
              </p>
            )}
            <VerdictCard
              verdict={verdict}
              budget={errorBudget(module.clockDev)}
              budgetNote={`Not in it, because subtracted exactly: the firmware's fnum rounding (under 0.9 c) and its table trim (${fmtC(BUDGET.tableTrimCents)})`}
              details={
                <TuningChart
                  results={module.results}
                  band={BUDGET.resonatorWorstCents}
                />
              }
            >
              {verdict.remedies.length > 0 && (
                <div className="remedy">
                  {verdict.remedies.includes('recalibrate') && (
                    <label className="choice">
                      <input
                        type="checkbox"
                        checked={restsReady}
                        onChange={(e) => setRestsReady(e.target.checked)}
                      />
                      All CV cables are unplugged and the three trimmers are
                      centered
                    </label>
                  )}
                  {[...new Set(verdict.remedies)].map((r) => (
                    <button
                      key={r}
                      type="button"
                      className="plain"
                      disabled={
                        run.running || (r === 'recalibrate' && !restsReady)
                      }
                      onClick={() => remedy(r)}
                    >
                      {REMEDY_LABEL[r]}
                    </button>
                  ))}
                </div>
              )}
            </VerdictCard>
            <div className="actions">
              <button
                type="button"
                className="plain"
                disabled={!out || run.running || !sel}
                onClick={checkSound}
              >
                Also measure my current sound
              </button>
              <span className="info">
                the selected cell (
                {sel
                  ? `scene ${sceneLetter(sel.sid)}, voice ${sel.cid + 1}`
                  : 'none'}
                ), against the test tone
              </span>
            </div>
            {sound && <VerdictCard verdict={sound.verdict} />}
          </>
        )}
      </div>
    </Panel>
  )
}
