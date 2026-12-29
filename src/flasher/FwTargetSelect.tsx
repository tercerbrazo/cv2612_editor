import React, { useEffect, useState } from 'react'
import { useSnapshot } from 'valtio'
import { fwTargetUi, saveTarget, useFwTarget } from '../fwTargetStore'
import { HelpLink } from '../help-link'
import { errorText } from '../utils/errorText'
import { isTargetVersion, TARGET_FROM_TEXT } from '../utils/fwTarget'
import { type FirmwareEntry, loadCatalog, nextBuild } from './firmwareCatalog'

// The firmware the editor speaks to: controls it lacks are marked ⚠, their CCs not sent.
export default function FwTargetSelect({ admin }: { admin: boolean }) {
  const target = useFwTarget()
  const ui = useSnapshot(fwTargetUi)
  const [releases, setReleases] = useState<FirmwareEntry[] | null>(null)
  const [next, setNext] = useState<FirmwareEntry | null>(null)
  const [error, setError] = useState<string | null>(null)
  useEffect(() => {
    loadCatalog().then(
      (c) => {
        setReleases(c.firmwares)
        setNext(nextBuild(c))
      },
      (e) => setError(errorText(e)),
    )
  }, [])
  const versions = [
    ...(admin ? [{ value: 'main', label: 'main (unreleased, bench)' }] : []),
    ...(next ? [{ value: 'next', label: `${next.label} (test build)` }] : []),
    ...[...new Map((releases ?? []).map((f) => [f.version, f])).values()].map(
      (f) => ({
        value: f.version,
        label: f.dev ? `${f.version} (beta)` : f.version,
      }),
    ),
  ]
  if (!versions.some((v) => v.value === target.version))
    versions.push({ value: target.version, label: target.version })
  return (
    <div className="system-midi" data-ui="fw-target">
      <span className="label">
        Module firmware
        <HelpLink topic="fw-target" />
      </span>
      <select
        value={target.version}
        disabled={target.from === 'telemetry'}
        onChange={(ev) => {
          const v = ev.target.value
          if (isTargetVersion(v)) saveTarget(v, 'pick')
        }}
      >
        {versions.map((v) => (
          <option key={v.value} value={v.value}>
            {v.label}
          </option>
        ))}
      </select>
      <span className="info">
        {target.unknown
          ? 'unknown (no version stamp), taken as the oldest; '
          : ''}
        {TARGET_FROM_TEXT[target.from]}. Controls it lacks are marked ⚠ and not
        sent
        {ui.dropped ? ` (${ui.dropped} messages held back so far)` : ''}.
        {ui.problem ? ` ${ui.problem}.` : ''}
        {error ? ` Release list unavailable: ${error}.` : ''}
      </span>
    </div>
  )
}
