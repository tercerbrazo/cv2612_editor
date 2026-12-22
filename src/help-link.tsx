import React, { createContext, useContext } from 'react'
import { Icon } from './icons'
import { type HelpTopic, helpAnchor, MANUAL_HELP } from './manual-help'
import { MANUAL_PATH } from './use-hash-view'

// App's tab switch to the in-app tutorial; without it the link loads /manual itself
export const OpenManual = createContext<((section: string) => void) | null>(
  null,
)

export const HelpLink = ({ topic }: { topic: HelpTopic }) => {
  const openManualAt = useContext(OpenManual)
  const anchor = helpAnchor(topic)
  // a marker, so the browser check can tell an accepted gap from a forgotten link
  if (!anchor) return <span hidden data-help={topic} />
  const { name } = MANUAL_HELP[topic]
  return (
    <a
      className="help"
      data-help={topic}
      href={MANUAL_PATH + anchor}
      aria-label={`Help: ${name}`}
      title={`${name}, in the tutorial`}
      onClick={(ev) => {
        if (!openManualAt || ev.ctrlKey || ev.metaKey || ev.shiftKey) return
        ev.preventDefault()
        openManualAt(anchor)
      }}
    >
      <Icon name="help" />
    </a>
  )
}
