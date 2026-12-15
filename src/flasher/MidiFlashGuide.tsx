import React from 'react'
import {
  BOOT_LED_DONE,
  BOOT_LED_ERROR,
  BOOT_LED_WAITING,
} from '../utils/bootProtocol.gen'
import LedDot from './LedDot'

// The module can't answer over MIDI: the user reads its LED and tells the editor.
export type MidiStep = 'ask-blue' | 'not-blue' | 'ask-done' | 'red'

export default function MidiFlashGuide({
  step,
  admin,
  onSend,
  onStep,
  onDone,
}: {
  step: MidiStep
  admin: boolean
  onSend: () => void
  onStep: (s: MidiStep | null) => void
  onDone: () => void
}) {
  if (step === 'ask-blue')
    return (
      <div className="guide">
        <p>
          <LedDot code={BOOT_LED_WAITING} /> Is the module's LED <b>blue</b>{' '}
          now?
        </p>
        <div className="answers">
          <button type="button" className="primary" onClick={onSend}>
            Yes, send the firmware
          </button>
          <button
            type="button"
            className="plain"
            onClick={() => onStep('not-blue')}
          >
            No
          </button>
        </div>
      </div>
    )

  if (step === 'not-blue')
    return (
      <div className="guide">
        <p>
          The module didn't enter the bootloader. Did its LED <b>blink grey</b>{' '}
          when you pressed Flash? (Firmware 2.2 blinks on every SysEx; press
          Flash again to look.)
        </p>
        <ol>
          <li>
            <b>No blink: the SysEx is not reaching the module.</b> Run the
            interface test above; if it fails, use another interface. If it
            passes, check the MIDI cable and the TRS adapter type.
          </li>
          <li>
            <b>It blinked but stayed off blue:</b> the module has no MIDI
            bootloader.{' '}
            {admin
              ? 'Flash it once over ICSP with “Include the MIDI bootloader”.'
              : 'It needs a one-time flash at the workshop.'}
          </li>
          <li>
            <b>The firmware is older than 2.2</b> (no blink, no entry by
            itself): power off the rack, hold the module button, power on.{' '}
            <LedDot code={BOOT_LED_WAITING} /> blue now?{' '}
            <button type="button" className="plain" onClick={onSend}>
              It's blue: send the firmware
            </button>
          </li>
          <li>
            <b>Not blue even with the button:</b> the module has no MIDI
            bootloader.{' '}
            {admin
              ? 'Flash it once over ICSP with “Include the MIDI bootloader”.'
              : 'It needs a one-time flash at the workshop.'}
          </li>
          <li>
            <b>No LED at all:</b> check the rack power and the module's power
            cable.
          </li>
        </ol>
        <div className="answers">
          <button type="button" className="plain" onClick={() => onStep(null)}>
            Close
          </button>
        </div>
      </div>
    )

  if (step === 'ask-done')
    return (
      <div className="guide">
        <p>
          <LedDot code={BOOT_LED_DONE} /> Did the LED flash <b>green</b> and the
          module start normally?
        </p>
        <div className="answers">
          <button type="button" className="primary" onClick={onDone}>
            Yes
          </button>
          <button type="button" className="plain" onClick={() => onStep('red')}>
            No, it's red
          </button>
        </div>
      </div>
    )

  return (
    <div className="guide">
      <p>
        <LedDot code={BOOT_LED_ERROR} /> A frame arrived damaged and the module
        refused it. It stays in the bootloader, safe, waiting for a new upload.
      </p>
      <div className="answers">
        <button type="button" className="primary" onClick={onSend}>
          Send it again
        </button>
        <span className="info">fails again? run the interface test above</span>
      </div>
    </div>
  )
}
