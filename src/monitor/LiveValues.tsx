import React from 'react'
import { versionKey } from '../flasher/firmwareCatalog'
import { THEME } from '../theme.gen'
import { FW_VERSION_LATEST, HW_REVISION } from '../utils/firmwareVersion.gen'
import { bendDisplay, modVolts, noteName, pitchVolts } from './format'
import { freqHz, type MonitorState, modeName, QUANTIZE_NAMES } from './frames'
import { type CvLine, type ModLine } from './parsers'

// min free SRAM (bytes) below which the RAM row turns amber; 0 is always crit
const RAM_WARN_BYTES = 48

// act: undefined = no activity dot; true/false = dot lit/dim (lights when
// the row's fields changed within the last 500ms, per delta-frame bitmask)
const Row = ({
  k,
  v,
  act,
}: {
  k: string
  v: React.ReactNode
  act?: boolean
}) => (
  <div className="row">
    <span className="k">
      {act !== undefined && <i className={act ? 'dot on' : 'dot'} />}
      {k}
    </span>
    <span className="v">{v}</span>
  </div>
)

export const LiveValues = ({
  cv,
  mod,
  st,
  patchText,
  activity,
}: {
  cv: CvLine | null
  mod: ModLine | null
  st: MonitorState | null
  patchText: string | null
  // per-field time of the last change, from the state-frame bitmasks
  activity: Record<string, number>
}) => {
  // activity: true if any of the named fields changed in the last 500ms
  const nowRt = performance.now()
  const hot = (...names: string[]) =>
    names.some((n) => nowRt - (activity[n] ?? Number.NEGATIVE_INFINITY) < 500)

  return (
    <div className="live">
      <h5>Live values</h5>
      {cv ? (
        <>
          <Row k="t" v={`${cv.t} ms`} />
          <Row k="mode" v={`[${cv.mode}]`} />
          <Row k="note" v={cv.note} />
          <Row
            k="P raw"
            v={`${cv.pitchRaw} (${cv.pitchVolts}V d:${cv.pitchDev})`}
          />
          <Row k="T / tu" v={`${cv.transpose} / ${cv.tuning}`} />
          <Row k="C" v={cv.c} />
          <Row k="CV" v={cv.cv} />
          <Row k="PB" v={cv.pb} />
          <Row k="F" v={`${cv.f} (${freqHz(cv.cv).toFixed(1)} Hz)`} />
          <Row
            k="X / Y / Z"
            v={`${cv.x}${cv.xConn ? '*' : '.'} ${cv.y}${
              cv.yConn ? '*' : '.'
            } ${cv.z}${cv.zConn ? '*' : '.'}`}
          />
          <Row k="K" v={cv.k} />
          <Row k="aX/aY/aZ" v={`${cv.ax} / ${cv.ay} / ${cv.az}`} />
          <Row k="mod wxyz" v={`${cv.modW},${cv.modX},${cv.modY},${cv.modZ}`} />
          <Row
            k="CC mask"
            v={cv.ccMask !== null ? `0x${cv.ccMask.toString(16)}` : '—'}
          />
          <Row
            k="RGB"
            v={
              <>
                <i
                  className="swatch"
                  style={{
                    background: `rgb(${cv.rgb[0]},${cv.rgb[1]},${cv.rgb[2]})`,
                  }}
                />{' '}
                {cv.rgb.join(',')}
              </>
            }
          />
        </>
      ) : (
        // binary frames alone (DBG_STATE without DBG_CV) fill the STATE
        // block below, so only claim we are waiting when nothing arrives
        !st && (
          <p className="hint">waiting for telemetry (DBG_STATE / DBG_CV)…</p>
        )
      )}
      {st && (
        <>
          <h5>STATE (20Hz)</h5>
          <Row
            k="note / mode"
            act={hot('note', 'mode')}
            v={`${noteName(st.note)} (${st.note}) [${modeName(st.mode)}]${
              st.quantize
                ? ` Q:${QUANTIZE_NAMES[st.quantize] ?? st.quantize}`
                : ''
            }`}
          />
          <Row
            k="P / CV"
            act={hot('pitchRaw', 'cv')}
            v={`${pitchVolts(st.pitchRaw)}V (${st.pitchRaw}) / ${st.cv}`}
          />
          <Row
            k="PB"
            act={hot('bend')}
            v={`${bendDisplay(st.bend)} (${st.bend})`}
          />
          <Row
            k="X"
            act={hot('x', 'jack')}
            v={`${modVolts(st.x)}V (${st.x})${st.xConn ? '*' : '.'}`}
          />
          <Row
            k="Y"
            act={hot('y', 'jack')}
            v={`${modVolts(st.y)}V (${st.y})${st.yConn ? '*' : '.'}`}
          />
          <Row
            k="Z"
            act={hot('z', 'jack')}
            v={`${modVolts(st.z)}V (${st.z})${st.zConn ? '*' : '.'}`}
          />
          <Row
            k="button / gate"
            act={hot('button', 'gate')}
            v={
              <>
                <i className={st.button ? 'led on' : 'led'} />
                {'button  '}
                <i className={st.gate ? 'led on' : 'led'} />
                {'gate'}
              </>
            }
          />
          <Row k="K" act={hot('k')} v={st.k} />
          <Row
            k="aX/aY/aZ"
            act={hot('ax', 'ay', 'az')}
            v={(
              [
                ['aX', st.ax, st.axOpen],
                ['aY', st.ay, st.ayOpen],
                ['aZ', st.az, st.azOpen],
              ] as const
            ).map(([name, val, open], i) => (
              <React.Fragment key={name}>
                {i > 0 && ' / '}
                <span
                  style={open ? { color: THEME.red } : undefined}
                  title={
                    open
                      ? `trimmer ${name} disconnected (wiper open)`
                      : undefined
                  }
                >
                  {val}
                  {open && ' ⚠ OPEN'}
                </span>
              </React.Fragment>
            ))}
          />
          <Row
            k="mod wxyz"
            act={hot('modW', 'modX', 'modY', 'modZ')}
            v={`${st.modW},${st.modX},${st.modY},${st.modZ}`}
          />
          <Row k="tu / tr" act={hot('tu', 'tr')} v={`${st.tu} / ${st.tr}`} />
          <Row
            k="TL0 / TL3"
            act={hot('tl0', 'tl3')}
            v={`${st.tl0} / ${st.tl3}`}
          />
          <Row k="loop / drops" v={`${st.loopRate}/s / ${st.dropCount}`} />
          <Row
            k="firmware"
            v={
              <span
                className={`ram ${
                  st.fwVersion === null ||
                  versionKey(st.fwVersion) < versionKey(FW_VERSION_LATEST)
                    ? 'warn'
                    : 'ok'
                }`}
                title={`latest release ${FW_VERSION_LATEST}, hardware ${HW_REVISION}`}
              >
                {st.fwVersion ?? `older than ${FW_VERSION_LATEST}`}
              </span>
            }
          />
          {st.stackFree !== null && (
            <Row
              k="free RAM"
              v={
                <span
                  className={`ram ${
                    st.stackFree === 0
                      ? 'crit'
                      : st.stackFree < RAM_WARN_BYTES
                        ? 'warn'
                        : 'ok'
                  }`}
                  title="free SRAM below the stack at telemetry-send time (bytes)"
                >
                  {st.stackFree} B{st.stackFree === 0 && ' ⚠'}
                </span>
              }
            />
          )}
        </>
      )}
      {mod && (
        <>
          <h5>MOD</h5>
          <Row k="w / x" v={`${mod.w} / ${mod.x}`} />
          <Row k="ax/ay/az" v={`${mod.ax} / ${mod.ay} / ${mod.az}`} />
          <Row k="K" v={mod.k} />
          <Row k="raw X" v={`${mod.raw}${mod.rawConn ? '*' : '.'}`} />
          <Row k="mm" v={mod.mm} />
          <Row k="TL0 / TL3" v={`${mod.tl0} / ${mod.tl3}`} />
        </>
      )}
      {patchText && (
        <>
          <h5>PATCH TL0/TL3</h5>
          <Row k="A B C D" v={patchText} />
        </>
      )}
    </div>
  )
}
