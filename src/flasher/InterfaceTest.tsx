import React, { useEffect, useState } from 'react'
import { NOT_OWNER, ownsEditor } from '../tab-owner'
import { errorText } from '../utils/errorText'
import { memToFrames } from '../utils/midiFlasher'
import {
  guessInput,
  type LoopbackReport,
  loopbackProbes,
  loopbackText,
  type MidiInputLike,
  runLoopback,
} from '../utils/midiLoopback'
import type { Image } from './firmwareCatalog'

// The interface's OUT patched into its own IN echoes the update traffic back.
export default function InterfaceTest({
  outputId,
  image,
  disabled,
}: {
  outputId: string
  image: () => Promise<Image>
  disabled: boolean
}) {
  const [access, setAccess] = useState<MIDIAccess | null>(null)
  const [inputs, setInputs] = useState<MIDIInput[]>([])
  const [inputId, setInputId] = useState('')
  const [busy, setBusy] = useState(false)
  const [progress, setProgress] = useState<[number, number] | null>(null)
  const [report, setReport] = useState<LoopbackReport | null>(null)
  const [error, setError] = useState<string | null>(null)

  useEffect(() => {
    let ma: MIDIAccess | null = null
    const update = () => ma && setInputs(Array.from(ma.inputs.values()))
    navigator
      .requestMIDIAccess({ sysex: true })
      .then((a) => {
        ma = a
        setAccess(a)
        update()
        a.addEventListener('statechange', update)
      })
      .catch((e) => setError(`no MIDI access with SysEx: ${errorText(e)}`))
    return () => ma?.removeEventListener('statechange', update)
  }, [])

  const outName = access?.outputs.get(outputId)?.name ?? null
  const chosen =
    inputs.find((i) => i.id === inputId) ?? guessInput(inputs, outName)

  const test = async () => {
    setReport(null)
    setError(null)
    const out = access?.outputs.get(outputId)
    if (!out) return setError('pick a MIDI output first')
    if (!ownsEditor()) return setError(NOT_OWNER)
    if (!chosen)
      return setError('this computer shows no MIDI input to listen on')
    setBusy(true)
    try {
      const probes = loopbackProbes(memToFrames((await image()).mem))
      const inp = chosen as unknown as MidiInputLike
      setReport(
        await runLoopback(out, inp, probes, (d, t) => setProgress([d, t])),
      )
    } catch (e) {
      setError(errorText(e))
    } finally {
      setBusy(false)
      setProgress(null)
    }
  }

  return (
    <>
      <span className="label">Interface test</span>
      <div className="field">
        <select
          disabled={busy || disabled || !inputs.length}
          value={chosen?.id ?? ''}
          onChange={(ev) => setInputId(ev.target.value)}
        >
          {!inputs.length && <option value="">no MIDI input</option>}
          {inputs.map((i) => (
            <option key={i.id} value={i.id}>
              {i.name}
            </option>
          ))}
        </select>
        <button
          type="button"
          className="plain"
          disabled={busy || disabled || !chosen || !outputId}
          onClick={() => void test()}
        >
          {busy
            ? `Testing ${progress ? `${progress[0]}/${progress[1]}` : '…'}`
            : 'Test interface'}
        </button>
      </div>
      <span />
      <div className="field info">
        patch the interface's MIDI OUT into its own MIDI IN (module unplugged) ·
        ~3 s
      </div>
      {(report || error) && (
        <>
          <span />
          <div
            className={`field ${report?.verdict === 'ok' ? 'good' : 'warn'}`}
          >
            {error ?? (report && loopbackText(report))}
          </div>
        </>
      )}
    </>
  )
}
