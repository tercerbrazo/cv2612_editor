import React, { useEffect, useState } from 'react'
import MidiIO from '../midi-io'
import { eraseEeprom, flashFirmware, EepromMode } from '../utils/ispFlasher'
import { flashOverMidi, memToFrames, openSysexOutput } from '../utils/midiFlasher'
import { getSerial, openBridgePort, BRIDGE_BAUD, SerialPortLike } from '../utils/serialBridge'
import {
  appOnly,
  Catalog,
  FirmwareEntry,
  Image,
  imageFromHex,
  loadBootloader,
  loadCatalog,
  loadImage,
  withBootloader,
} from './firmwareCatalog'
import './flasher.sass'

type Via = 'icsp' | 'midi'
type Source = { kind: 'release'; id: string } | { kind: 'file'; name: string; image: Image }

const VIA_LABEL: Record<Via, string> = { icsp: 'ICSP', midi: 'MIDI' }
const VIA_INFO: Record<Via, string> = {
  icsp: `Uno con ArduinoISP en el header ICSP · ${BRIDGE_BAUD} baud`,
  midi: 'Interfaz MIDI al MIDI IN del módulo · 31250 baud, ~13 s',
}
const LED_LEGEND = 'LED: azul esperando · cian/azul grabando · verde listo · rojo reintentar'

// internal (#programmer): every way and option. public (#firmware): MIDI + releases.
export default function FirmwareFlasher({ internal }: { internal: boolean }) {
  const vias: Via[] = internal ? ['icsp', 'midi'] : ['midi']
  const [catalog, setCatalog] = useState<Catalog | null>(null)
  const [via, setVia] = useState<Via>(vias[0])
  const [source, setSource] = useState<Source | null>(null)
  const [withBoot, setWithBoot] = useState(true)
  const [eeprom, setEeprom] = useState<EepromMode>('keep')
  const [busy, setBusy] = useState(false)
  const [status, setStatus] = useState('')
  const [, setTick] = useState(0)

  useEffect(() => MidiIO.sub('midiStateChanged', () => setTick((v) => v + 1)), [])
  useEffect(() => {
    loadCatalog()
      .then((c) => {
        setCatalog(c)
        const first = c.firmwares.find((f) => internal || !f.dev)
        if (first) setSource({ kind: 'release', id: first.id })
      })
      .catch((e) => setStatus(`✕ ${e instanceof Error ? e.message : String(e)}`))
  }, [internal])

  const releases = (catalog?.firmwares ?? []).filter((f) => internal || !f.dev)
  const entry: FirmwareEntry | undefined =
    source?.kind === 'release' ? releases.find((f) => f.id === source.id) : undefined
  const outputs = MidiIO.getOutputs()
  const midiOutId = MidiIO.getMidiOutId()

  const blocker =
    !source ? 'elegí un firmware'
    : via === 'icsp' && !getSerial() ? 'este navegador no tiene Web Serial (usá Chrome)'
    : via === 'midi' && !outputs.some((o) => o.id === midiOutId) ? 'elegí una salida MIDI'
    : null

  const pickFile = async (file: File | undefined) => {
    if (!file) return
    try {
      setSource({ kind: 'file', name: file.name, image: imageFromHex(await file.text()) })
      setStatus('')
    } catch (e) {
      setStatus(`✕ ${file.name}: ${e instanceof Error ? e.message : String(e)}`)
    }
  }

  const withPort = async <T,>(fn: (port: SerialPortLike) => Promise<T>): Promise<T> => {
    const port = await openBridgePort()
    try {
      return await fn(port)
    } finally {
      try {
        await port.close()
      } catch {
        // already closed / device gone
      }
    }
  }

  const run = async (fn: () => Promise<string>) => {
    if (busy) return
    setBusy(true)
    try {
      setStatus(await fn())
    } catch (e) {
      setStatus(`✕ ${e instanceof Error ? e.message : String(e)}`)
    } finally {
      setBusy(false)
    }
  }

  const flash = () =>
    run(async () => {
      if (!source || !catalog) throw new Error('elegí un firmware')
      setStatus(`Flasheando por ${VIA_LABEL[via]}…`)
      const image = source.kind === 'file' ? source.image : await loadImage(entry!.file)
      if (via === 'midi') {
        const out = await openSysexOutput(midiOutId)
        const frames = memToFrames(image.mem)
        const r = await flashOverMidi(out, frames, (d, t) =>
          setStatus(`Flasheando por MIDI… ${d}/${t}`),
        )
        return `✅ Firmware enviado por MIDI (${r.frames} páginas, ${r.seconds.toFixed(0)} s). Confirmá con el LED: verde y arranque = listo; rojo = flasheá de nuevo.`
      }
      const img = withBoot ? withBootloader(image, await loadBootloader(catalog)) : appOnly(image)
      const r = await withPort((port) =>
        flashFirmware(port, img.mem, (ph, d, t) => setStatus(`Flasheando por ICSP… ${ph} ${d}/${t}`), eeprom),
      )
      const fuse = `hfuse 0x${r.hfuseBefore.toString(16)}→0x${r.hfuseAfter.toString(16)}`
      if (r.verifyBad) return `✕ Verificación fallida en ${r.verifyBad} páginas (${fuse}). Flasheá de nuevo.`
      return `✅ Firmware flasheado por ICSP (${r.pages} páginas, ${r.seconds.toFixed(0)} s, ${
        r.bootloader ? 'con bootloader MIDI' : 'sin bootloader'
      }, EEPROM ${eeprom === 'keep' ? 'conservada' : 'de fábrica'}, ${fuse}).`
    })

  const wipeEeprom = () =>
    run(async () => {
      setStatus('Borrando EEPROM por ICSP…')
      await withPort((port) => eraseEeprom(port, (ph, d, t) => setStatus(`Borrando EEPROM… ${ph} ${d}/${t}`)))
      return '✅ EEPROM borrada: el banco de fábrica se recarga al encender.'
    })

  return (
    <div className="flasher">
      <h5>Flashear firmware</h5>

      {vias.length > 1 && (
        <div className="row">
          <span className="label">Vía</span>
          {vias.map((v) => (
            <label key={v}>
              <input type="radio" checked={via === v} disabled={busy} onChange={() => setVia(v)} />
              {VIA_LABEL[v]}
            </label>
          ))}
        </div>
      )}
      <div className="row info">{VIA_INFO[via]}</div>

      <div className="row">
        <span className="label">Firmware</span>
        <select
          disabled={busy || !releases.length}
          value={source?.kind === 'release' ? source.id : ''}
          onChange={(ev) => setSource({ kind: 'release', id: ev.target.value })}
        >
          {source?.kind === 'file' && <option value="">{source.name} (archivo)</option>}
          {releases.map((f) => (
            <option key={f.id} value={f.id}>
              {f.label}
            </option>
          ))}
        </select>
        {internal && (
          <label className="file">
            Cargar archivo .hex…
            <input type="file" accept=".hex" disabled={busy} onChange={(ev) => void pickFile(ev.target.files?.[0])} />
          </label>
        )}
      </div>
      {source && (
        <div className="row info">
          {source.kind === 'file'
            ? `${source.name}: ${source.image.appBytes} B${source.image.hasBootloader ? ', trae su propio bootloader' : ''}`
            : entry && `${entry.bytes} B${entry.dev ? ' · build de desarrollo' : ''}`}
          {via === 'midi' && entry && !entry.enterCc && (
            <span className="warn">
              {' '}
              · Este firmware no entra solo al bootloader: apagá el rack, mantené el botón apretado y prendé.
            </span>
          )}
        </div>
      )}

      {via === 'icsp' && (
        <>
          <div className="row">
            <label>
              <input type="checkbox" checked={withBoot} disabled={busy} onChange={(ev) => setWithBoot(ev.target.checked)} />
              Incluir bootloader MIDI
            </label>
          </div>
          <div className="row">
            <span className="label">EEPROM</span>
            <label>
              <input type="radio" checked={eeprom === 'keep'} disabled={busy} onChange={() => setEeprom('keep')} />
              conservar patches
            </label>
            <label>
              <input type="radio" checked={eeprom === 'factory'} disabled={busy} onChange={() => setEeprom('factory')} />
              volver a fábrica
            </label>
          </div>
        </>
      )}

      {via === 'midi' && (
        <>
          <div className="row">
            <span className="label">Salida MIDI</span>
            <select
              disabled={busy}
              value={outputs.some((o) => o.id === midiOutId) ? midiOutId : ''}
              onChange={(ev) => {
                MidiIO.setMidiOutId(ev.target.value)
                setTick((v) => v + 1)
              }}
            >
              <option value="">—</option>
              {outputs.map((o) => (
                <option key={o.id} value={o.id}>
                  {o.name}
                </option>
              ))}
            </select>
          </div>
          <div className="row info">Conserva tus patches. El módulo no responde por MIDI: {LED_LEGEND}.</div>
        </>
      )}

      <div className="row">
        <button type="button" disabled={busy || blocker !== null} onClick={() => void flash()}>
          Flashear firmware
        </button>
        {via === 'icsp' && (
          <button type="button" className="secondary" disabled={busy || !getSerial()} onClick={() => void wipeEeprom()}>
            Borrar EEPROM
          </button>
        )}
        {blocker && !busy && <span className="info">{blocker}</span>}
      </div>
      {status && <div className={`row status${status.startsWith('✕') ? ' error' : ''}`}>{status}</div>}
    </div>
  )
}
