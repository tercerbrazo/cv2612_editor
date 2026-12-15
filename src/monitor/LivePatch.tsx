import React from 'react'
import type { PatchFrame } from './frames'

// channels dim after this long without a fresh 'P' frame
// (full rotation is ~6s, so >10s means the stream stopped or drifted)
const PATCH_STALE_MS = 10000

export const LivePatch = ({
  channels,
}: {
  channels: ({ f: PatchFrame; rt: number } | null)[]
}) => {
  const nowRt = performance.now()
  return (
    <details className="patch-live">
      <summary>Live patch (chip)</summary>
      <div className="rows">
        {channels.map((e, i) => {
          // channels are positional (0..5), the index IS the identity
          const stale = e !== null && nowRt - e.rt > PATCH_STALE_MS
          const cls = e === null ? 'pch empty' : stale ? 'pch stale' : 'pch'
          if (e === null)
            return (
              // biome-ignore lint/suspicious/noArrayIndexKey: fixed-slot rows
              <div key={i} className={cls}>
                <span className="idx">ch{i}</span> —
              </div>
            )
          const { ch, raw } = e.f
          const hex = Array.from(raw, (b) =>
            b.toString(16).padStart(2, '0'),
          ).join(' ')
          return (
            <div
              // biome-ignore lint/suspicious/noArrayIndexKey: positional slot: the index is its identity
              key={i}
              className={cls}
              title={`ch ${i} — LR:${ch.lr} AMS:${ch.ams} FMS:${ch.fms}${
                stale ? ' (no refresh in >10s)' : ''
              }\nraw: ${hex}`}
            >
              <span className="idx">ch{i}</span> AL{ch.al} FB{ch.fb} · TL{' '}
              {ch.ops.map((op) => op.tl).join('/')}
            </div>
          )
        })}
      </div>
    </details>
  )
}
