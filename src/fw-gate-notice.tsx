import React, { useEffect, useState } from 'react'
import { loadCatalog, nextBuild } from './flasher/firmwareCatalog'
import { useFwTarget } from './fwTargetStore'
import { gateNoticeText } from './utils/fwGateText'

export const FwGateNotice = () => {
  const target = useFwTarget()
  const [nextLabel, setNextLabel] = useState<string | null>(null)
  useEffect(() => {
    loadCatalog().then(
      (c) => setNextLabel(nextBuild(c)?.label ?? null),
      () => setNextLabel(null),
    )
  }, [])
  const text = gateNoticeText(target, nextLabel)
  if (!text) return null
  return (
    <div className="share-notice warn fw-gate-notice" role="status">
      <span>{text}</span>
    </div>
  )
}
