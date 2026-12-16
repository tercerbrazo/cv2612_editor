import React from 'react'
import { useSnapshot } from 'valtio'
import { state } from '../context'
import { Icon } from '../icons'
import { say } from '../share-notice'
import { previewInstrument, previewUi, stopPreview } from './preview'

type Props = {
  id: string
  instrument: Parameters<typeof previewInstrument>[1]
  className?: string
  label?: string
}

// plays one note; while it sounds the button shows stop and a click stops it
export function PreviewButton({
  id,
  instrument,
  className = 'preview',
  label = '',
}: Props) {
  const on = useSnapshot(previewUi).playing === id
  return (
    <button
      type="button"
      className={`${className}${on ? ' playing' : ''}`}
      aria-label={label ? undefined : on ? 'stop' : 'play'}
      title={on ? 'Stop' : 'Preview (emulated YM2612)'}
      onClick={() =>
        on
          ? stopPreview()
          : previewInstrument(id, instrument, state.settings.portamento).catch(
              (e) => say(`Preview failed: ${e.message}`, true),
            )
      }
    >
      <Icon name={on ? 'stop' : 'play'} />
      {label && ` ${on ? 'Stop' : label}`}
    </button>
  )
}
