import React, { type ReactNode } from 'react'

// one MIDI bar control: its caption and activity LED above, the control below
export const MidiField = ({
  caption,
  led,
  warn = false,
  children,
}: {
  caption: string
  led?: boolean
  warn?: boolean
  children: ReactNode
}) => (
  <div className="field">
    <span className={`caption ${warn ? 'no-out' : ''}`}>
      {caption}
      {led !== undefined && <i className={led ? 'active' : ''} />}
    </span>
    {children}
  </div>
)
