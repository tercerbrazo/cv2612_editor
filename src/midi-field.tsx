import React, { type ReactNode } from 'react'
import { HelpLink } from './help-link'
import type { HelpTopic } from './manual-help'

// one MIDI bar control: its caption and activity LED above, the control below
export const MidiField = ({
  caption,
  help,
  led,
  warn = false,
  children,
}: {
  caption: string
  help: HelpTopic
  led?: boolean
  warn?: boolean
  children: ReactNode
}) => (
  <div className="field">
    <span className={`caption ${warn ? 'no-out' : ''}`}>
      {caption}
      {led !== undefined && <i className={led ? 'active' : ''} />}
      <HelpLink topic={help} />
    </span>
    {children}
  </div>
)
