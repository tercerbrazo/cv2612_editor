import React from 'react'
import { useSnapshot } from 'valtio'
import { say } from '../share-notice'
import { previewInstrument, previewUi, stopPreview } from './preview'

type Props = {
  id: string
  instrument: Parameters<typeof previewInstrument>[1]
  className?: string
  label?: string
}

// ▶ plays one note; while it sounds the button shows ■ and a click stops it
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
      title={on ? 'Stop' : 'Preview (emulated YM2612)'}
      onClick={() =>
        on
          ? stopPreview()
          : previewInstrument(id, instrument).catch((e) =>
              say(`Preview failed: ${e.message}`, true),
            )
      }
    >
      {on ? '■' : '▶'}
      {label && ` ${on ? 'Stop' : label}`}
    </button>
  )
}
