import React from 'react'
import { useSnapshot } from 'valtio'
import { Icon } from '../icons'
import { say } from '../share-notice'
import {
  type PreviewSound,
  previewSound,
  previewUi,
  stopPreview,
} from './preview'

type Props = PreviewSound & {
  id: string
  className?: string
  label?: string
}

// plays the phrase; while it sounds the button shows stop and a click stops it
export function PreviewButton({
  id,
  className = 'preview',
  label = '',
  ...sound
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
          : previewSound(id, sound).catch((e) =>
              say(`Preview failed: ${e.message}`, true),
            )
      }
    >
      <Icon name={on ? 'stop' : 'play'} />
      {label && ` ${on ? 'Stop' : label}`}
    </button>
  )
}
