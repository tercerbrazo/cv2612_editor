import React, {
  type ChangeEvent,
  type MouseEventHandler,
  type PointerEvent,
  useRef,
} from 'react'
import { AxisMark } from './axis-mark'
import {
  toggleParamBinding,
  updateParam,
  useBinding,
  useParam,
} from './context'
import { useParamGate } from './fwTargetStore'
import { displayParam } from './utils/paramDisplay'
import { getParamMeta } from './utils/paramsHelpers'

type SliderProps = {
  id: Param
  op?: OperatorId
  // de-emphasise: value reaches the module but is inaudible now. Still editable.
  inert?: boolean
  // override tooltip (kept short for the fixed bubble): role-aware TL text
  dataTitle?: string
  // a second parameter kept equal to this one, shown under `label`
  mirror?: Param
  label?: string
}

const Slider = ({
  id,
  op = 0,
  inert = false,
  dataTitle,
  mirror,
  label = id,
}: SliderProps) => {
  const { title, min, max } = getParamMeta(id)
  const { bindingIndex, mark, bindingId } = useBinding(id, op)
  const { value, mixed: ownMixed, ccHint } = useParam(id, op)
  const locked = useParamGate(id)
  // a mirrored pair that differs (an older save) reads as mixed until it is moved
  const twin = useParam(mirror ?? id, op)
  const mixed = ownMixed || twin.mixed || twin.value !== value

  const learn = !locked && bindingIndex !== undefined && bindingId !== undefined
  const className = `slider ${learn ? 'learn' : ''} ${mixed ? 'mixed' : ''} ${
    inert ? 'inert' : ''
  } ${locked ? 'fw-locked' : ''}`

  const write = (val: number) => {
    updateParam(id, op, val)
    if (mirror) updateParam(mirror, op, val)
  }
  const onChange = (ev: ChangeEvent<HTMLInputElement>) => {
    ev.preventDefault()
    write(parseInt(ev.target.value, 10))
  }
  // mixed cells show the edited (last clicked) one's value; a primary press there fires no change, so commit it
  // (only that: Tab, right-click or a learn-mode click must leave the cells alone)
  const pressed = useRef(false)
  const onPointerDown = (ev: PointerEvent<HTMLInputElement>) => {
    pressed.current = ev.button === 0 && !learn
  }
  const commitMixed = (ev: PointerEvent<HTMLInputElement>) => {
    if (pressed.current && mixed) write(parseInt(ev.currentTarget.value, 10))
    pressed.current = false
  }

  const onClick: MouseEventHandler<HTMLDivElement> = (ev) => {
    ev.preventDefault()
    // !== undefined: lfo's binding index is 0, which is falsy
    if (!locked && bindingIndex !== undefined) {
      toggleParamBinding(id, op)
    }
  }

  return (
    // biome-ignore lint/a11y/noStaticElementInteractions lint/a11y/useKeyWithClickEvents: mouse-only control; keyboard access is its own change
    <div
      className={className}
      onClick={onClick}
      data-title={locked ?? dataTitle ?? `${title} - ${ccHint}`}
      data-param={id}
    >
      {/* biome-ignore lint/a11y/noLabelWithoutControl: caption beside its control, not a form label */}
      <label>
        {label}
        <AxisMark {...mark} />
      </label>
      <input
        type="range"
        step={1}
        min={min}
        max={max}
        value={value}
        disabled={!!locked}
        aria-disabled={!!locked}
        onChange={onChange}
        onPointerDown={onPointerDown}
        onPointerUp={commitMixed}
      />
      <span>{displayParam(id, value)}</span>
    </div>
  )
}

export default Slider
