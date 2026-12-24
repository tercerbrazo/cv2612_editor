import React, { type ReactNode } from 'react'

// one MIDI bar control: its caption and activity LED above, the control below
export const MidiField = ({
  caption,
  led,
  children,
}: {
  caption: string
  led?: boolean
  children: ReactNode
}) => (
  <div className="field">
    <span className="caption">
      {caption}
      {led !== undefined && <i className={led ? 'active' : ''} />}
    </span>
    {children}
  </div>
)
