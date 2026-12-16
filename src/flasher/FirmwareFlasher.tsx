import React, { useEffect, useRef, useState } from 'react'
import { snapshot, useSnapshot } from 'valtio'
import { DEFAULT_BANK_IDS, state } from '../context'
import MidiIO from '../midi-io'
import { holdReload } from '../utils/appUpdate'
import { errorText } from '../utils/errorText'
import {
  type EepromMode,
  eraseEeprom,
  flashFirmware,
} from '../utils/ispFlasher'
import {
  enterBootloader,
  estimateSeconds,
  expectedLed,
  memToFrames,
  openSysexOutput,
  sendFrames,
} from '../utils/midiFlasher'
import { INIT_INSTRUMENT_ID } from '../utils/persist'
import {
  BRIDGE_BAUD,
  bridgeOwner,
  claimBridge,
  getSerial,
  onBridgeChange,
  openBridgePort,
  releaseBridge,
  type SerialPortLike,
} from '../utils/serialBridge'
import {
  BankError,
  bankIds,
  bankSummary,
  isShippedBank,
  withUserBank,
} from './bank'
import {
  appOnly,
  type Catalog,
  changelogUrl,
  type FirmwareEntry,
  type Image,
  imageFromHex,
  loadBootloader,
  loadCatalog,
  loadImage,
  withBootloader,
} from './firmwareCatalog'
import InterfaceTest from './InterfaceTest'
import LedDot, { LED_NAME, LedLegend } from './LedDot'
import MidiFlashGuide, { type MidiStep } from './MidiFlashGuide'
import MidiOutputSelect from './MidiOutputSelect'
import { type OnModule, recordFlash } from './onModule'
import { saveOnModule } from './onModuleStore'
import Panel from './Panel'
import './flasher.sass'

type Route = 'icsp' | 'midi'
// an image and the instrument names its bank holds, taken together
type Flashable = { image: Image; names: string[] }
type Source =
  | { kind: 'release'; id: string }
  | { kind: 'file'; name: string; image: Image }
type Status = {
  kind: 'busy' | 'ok' | 'error'
  text: string
  done?: number
  total?: number
}

const ROUTE_LABEL: Record<Route, string> = { icsp: 'ICSP', midi: 'MIDI' }
const ROUTE_INFO: Record<Route, string> = {
  icsp: `Uno running ArduinoISP on the module's ICSP header · ${BRIDGE_BAUD} baud`,
  midi: "MIDI interface into the module's MIDI IN · 31250 baud",
}

// admin (#admin): every route and option. public (/system): MIDI + releases,
// with the MIDI output chosen once for the whole page (ownMidiOutput = false).
export default function FirmwareFlasher({
  admin,
  ownMidiOutput = true,
}: {
  admin: boolean
  ownMidiOutput?: boolean
}) {
  const routes: Route[] = admin ? ['icsp', 'midi'] : ['midi']
  // users only get releases that reach the bootloader by themselves: an older one
  // would be a downgrade that then needs the button at power-up
  const offered = (f: FirmwareEntry) => admin || (!f.dev && f.autoEnter)
  const [catalog, setCatalog] = useState<Catalog | null>(null)
  const [route, setRoute] = useState<Route>(routes[0])
  const [source, setSource] = useState<Source | null>(null)
  const [withBoot, setWithBoot] = useState(true)
  const [eeprom, setEeprom] = useState<EepromMode>('keep')
  const [status, setStatus] = useState<Status | null>(null)
  const [, setTick] = useState(0)
  const [midiSeconds, setMidiSeconds] = useState<number | null>(null)
  const [midiStep, setMidiStep] = useState<MidiStep | null>(null)
  const [bankError, setBankError] = useState<string | null>(null)
  const [imageError, setImageError] = useState<string | null>(null)
  const snap = useSnapshot(state)
  const bankShipped = isShippedBank(snap.bank, DEFAULT_BANK_IDS)
  const bankKey = JSON.stringify(snap.bank)
  const busy = status?.kind === 'busy'
  const flashing = busy || midiStep !== null
  useEffect(() => (flashing ? holdReload() : undefined), [flashing])
  const refresh = () => setTick((v) => v + 1)

  // biome-ignore lint/correctness/useExhaustiveDependencies: refresh only bumps a counter; subscribe once
  useEffect(() => MidiIO.sub('midiStateChanged', refresh), [])
  // biome-ignore lint/correctness/useExhaustiveDependencies: refresh only bumps a counter; subscribe once
  useEffect(() => MidiIO.sub('midiOutSelected', refresh), [])
  // biome-ignore lint/correctness/useExhaustiveDependencies: refresh only bumps a counter; subscribe once
  useEffect(() => onBridgeChange(refresh), [])
  // biome-ignore lint/correctness/useExhaustiveDependencies: offered depends only on admin
  useEffect(() => {
    loadCatalog()
      .then((c) => {
        setCatalog(c)
        const first = c.firmwares.find(offered)
        if (first) setSource({ kind: 'release', id: first.id })
      })
      .catch((e) => setStatus({ kind: 'error', text: errorText(e) }))
  }, [admin])

  const releases = (catalog?.firmwares ?? []).filter(offered)
  const entry: FirmwareEntry | undefined =
    source?.kind === 'release'
      ? releases.find((f) => f.id === source.id)
      : undefined
  const outputs = MidiIO.getOutputs()
  const midiOutId = MidiIO.getMidiOutId()
  const monitorHoldsUno = bridgeOwner() === 'monitor'

  const blocker =
    !releases.length && !admin
      ? 'no firmware for MIDI updates has been released yet'
      : !source
        ? 'pick a firmware'
        : route === 'icsp' && !getSerial()
          ? 'this browser has no Web Serial (use Chrome)'
          : route === 'icsp' && monitorHoldsUno
            ? 'the Monitor holds the Uno: disconnect it first'
            : route === 'midi' && !outputs.some((o) => o.id === midiOutId)
              ? 'pick a MIDI output'
              : imageError
                ? `the firmware can't be loaded: ${imageError}`
                : bankError
                  ? `your instrument bank can't go into this firmware: ${bankError}`
                  : null

  // what a flash leaves in the module, as the bank panel compares against it
  const recordOf = ({ image, names }: Flashable): OnModule =>
    recordFlash(
      image.mem,
      names,
      entry?.label ?? (source?.kind === 'file' ? source.name : '?'),
      route,
      new Date(),
    )
  // a MIDI flash counts once the user confirms the green LED
  const midiSent = useRef<OnModule | null>(null)

  // every route flashes this: the chosen firmware carrying the user's bank. Bank and names
  // come from one snapshot taken before any await, so an edit mid-flash can't split them.
  const currentFlash = async (): Promise<Flashable> => {
    // frozen copies, read only here
    const { bank, library } = snapshot(state) as unknown as Pick<
      typeof state,
      'bank' | 'library'
    >
    const names = bankIds(
      bank,
      DEFAULT_BANK_IDS,
      library,
      INIT_INSTRUMENT_ID,
    ).map((id) => library[id].name)
    if (!source) throw new Error('pick a firmware first')
    const base =
      source.kind === 'file'
        ? source.image
        : entry
          ? await loadImage(entry.file)
          : null
    if (!base) throw new Error('pick a firmware first')
    const image = withUserBank(
      base,
      bank,
      DEFAULT_BANK_IDS,
      library,
      INIT_INSTRUMENT_ID,
    )
    return { image, names }
  }
  const currentImage = async () => (await currentFlash()).image

  // estimated from what currentImage would really send, so a bank it can't carry shows up here
  // biome-ignore lint/correctness/useExhaustiveDependencies: catalog, bank and library are the triggers; currentImage reads state
  useEffect(() => {
    let live = true
    setMidiSeconds(null)
    setBankError(null)
    setImageError(null)
    if (source)
      currentImage().then(
        (i) => live && setMidiSeconds(estimateSeconds(memToFrames(i.mem))),
        (e) => {
          if (!live) return
          if (e instanceof BankError) setBankError(e.message)
          else setImageError(errorText(e))
        },
      )
    return () => {
      live = false
    }
  }, [source, catalog, bankKey, snap.library])

  const pickFile = async (file: File | undefined) => {
    if (!file) return
    try {
      setSource({
        kind: 'file',
        name: file.name,
        image: imageFromHex(await file.text()),
      })
      setStatus(null)
    } catch (e) {
      setStatus({ kind: 'error', text: `${file.name}: ${errorText(e)}` })
    }
  }

  const withUno = async <T,>(
    fn: (port: SerialPortLike) => Promise<T>,
  ): Promise<T> => {
    if (!claimBridge('programmer'))
      throw new Error('the Monitor holds the Uno: disconnect it first')
    try {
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
    } finally {
      releaseBridge('programmer')
    }
  }

  const run = async (
    label: string,
    fn: (
      progress: (d: number, t: number, phase?: string) => void,
    ) => Promise<string>,
  ) => {
    if (busy) return
    const progress = (done: number, total: number, phase?: string) =>
      setStatus({
        kind: 'busy',
        text: phase ? `${label} · ${phase}` : label,
        done,
        total,
      })
    setStatus({ kind: 'busy', text: label })
    try {
      setStatus({ kind: 'ok', text: await fn(progress) })
    } catch (e) {
      setStatus({ kind: 'error', text: errorText(e) })
    }
  }

  // MIDI is one-way: enter, let the user confirm the blue LED, then send the pages
  // the image loads first: a failure must not leave the module waiting in the bootloader
  const enterMidi = () =>
    run('Asking the module to enter the bootloader', async () => {
      setMidiStep(null)
      await currentFlash()
      await enterBootloader(await openSysexOutput(midiOutId))
      setMidiStep('ask-blue')
      return 'Entry message sent: look at the module.'
    })

  const sendMidi = () =>
    run('Flashing over MIDI', async (progress) => {
      setMidiStep(null)
      const flashable = await currentFlash()
      const r = await sendFrames(
        await openSysexOutput(midiOutId),
        memToFrames(flashable.image.mem),
        (d, t) => progress(d, t),
      )
      midiSent.current = recordOf(flashable)
      setMidiStep('ask-done')
      return `Firmware sent over MIDI (${r.frames} pages, ${r.seconds.toFixed(0)} s).`
    })

  const flash = () =>
    route === 'midi'
      ? enterMidi()
      : run(`Flashing over ${ROUTE_LABEL[route]}`, async (progress) => {
          if (!source || !catalog) throw new Error('pick a firmware')
          const flashable = await currentFlash()
          const { image } = flashable
          const img = withBoot
            ? withBootloader(image, await loadBootloader(catalog))
            : appOnly(image)
          const r = await withUno((port) =>
            flashFirmware(
              port,
              img.mem,
              (ph, d, t) => progress(d, t, ph),
              eeprom,
            ),
          )
          const fuse = `lfuse 0x${r.lfuseBefore.toString(16)}→0x${r.lfuseAfter.toString(16)}, hfuse 0x${r.hfuseBefore.toString(16)}→0x${r.hfuseAfter.toString(16)}`
          if (r.verifyBad)
            throw new Error(
              `verify failed on ${r.verifyBad} pages (${fuse}): flash again`,
            )
          saveOnModule(recordOf(flashable))
          return `Firmware flashed over ICSP (${r.pages} pages, ${r.seconds.toFixed(0)} s, ${
            r.bootloader ? 'with MIDI bootloader' : 'no bootloader'
          }, EEPROM ${eeprom === 'keep' ? 'kept' : 'reset to factory'}, ${fuse}).`
        })

  const wipeEeprom = () =>
    run('Erasing EEPROM over ICSP', async (progress) => {
      await withUno((port) =>
        eraseEeprom(port, (ph, d, t) => progress(d, t, ph)),
      )
      return 'EEPROM reset: the factory bank reloads on the next power-up (firmware 2.2 keeps the calibration).'
    })

  const sourceInfo =
    source?.kind === 'file'
      ? `${source.image.appBytes} B from ${source.name}${source.image.hasBootloader ? ' · carries its own bootloader' : ''}`
      : entry && `${entry.bytes} B${entry.dev ? ' · development build' : ''}`

  return (
    <Panel id="firmware" title="Flash firmware">
      <div className="grid">
        {routes.length > 1 && (
          <>
            <span className="label">Route</span>
            <div className="field">
              {routes.map((r) => (
                <label key={r} className="choice">
                  <input
                    type="radio"
                    checked={route === r}
                    disabled={busy}
                    onChange={() => setRoute(r)}
                  />
                  {ROUTE_LABEL[r]}
                </label>
              ))}
              <span className="info">
                {ROUTE_INFO[route]}
                {route === 'midi' &&
                  midiSeconds !== null &&
                  ` · ~${Math.round(midiSeconds)} s`}
              </span>
            </div>
          </>
        )}
        {routes.length === 1 && (
          <>
            <span className="label">Route</span>
            <div className="field">
              <span className="info">
                {ROUTE_INFO[route]}
                {midiSeconds !== null && ` · ~${Math.round(midiSeconds)} s`}
              </span>
            </div>
          </>
        )}

        <span className="label">Firmware</span>
        <div className="field">
          <select
            disabled={busy || !releases.length}
            value={source?.kind === 'release' ? source.id : ''}
            onChange={(ev) =>
              setSource({ kind: 'release', id: ev.target.value })
            }
          >
            {source?.kind === 'file' && <option value="">{source.name}</option>}
            {releases.map((f) => (
              <option key={f.id} value={f.id}>
                {f.label}
              </option>
            ))}
          </select>
          {entry && (
            <span className="info">
              <a
                className="changelog"
                href={changelogUrl(entry.version)}
                target="_blank"
                rel="noreferrer"
              >
                Changelog
              </a>
            </span>
          )}
          {admin && (
            <label className={`file${busy ? ' disabled' : ''}`}>
              Load .hex…
              <input
                type="file"
                accept=".hex"
                disabled={busy}
                onChange={(ev) => void pickFile(ev.target.files?.[0])}
              />
            </label>
          )}
          {sourceInfo && <span className="info">{sourceInfo}</span>}
        </div>
        <span className="label">Bank</span>
        <div className="field">
          <span className={bankError ? 'warn' : 'info'}>
            {bankShipped
              ? 'factory instrument bank'
              : `your instrument bank (${bankSummary(snap.bank, DEFAULT_BANK_IDS)})`}
          </span>
        </div>
        {route === 'midi' && entry && !entry.autoEnter && (
          <>
            <span />
            <div className="field warn">
              This firmware can't enter the bootloader by itself: power off the
              rack, hold the module button and power on.
            </div>
          </>
        )}

        {route === 'icsp' && (
          <>
            <span className="label">Bootloader</span>
            <div className="field">
              <label className="choice">
                <input
                  type="checkbox"
                  checked={withBoot}
                  disabled={busy}
                  onChange={(ev) => setWithBoot(ev.target.checked)}
                />
                Include the MIDI bootloader
              </label>
            </div>
            <span className="label">EEPROM</span>
            <div className="field">
              <label className="choice">
                <input
                  type="radio"
                  checked={eeprom === 'keep'}
                  disabled={busy}
                  onChange={() => setEeprom('keep')}
                />
                Keep patches
              </label>
              <label className="choice">
                <input
                  type="radio"
                  checked={eeprom === 'factory'}
                  disabled={busy}
                  onChange={() => setEeprom('factory')}
                />
                Reset to factory
              </label>
            </div>
          </>
        )}

        {route === 'midi' && (
          <>
            {ownMidiOutput && (
              <>
                <span className="label">MIDI output</span>
                <div className="field">
                  <MidiOutputSelect disabled={busy} />
                </div>
              </>
            )}
            <InterfaceTest
              outputId={midiOutId}
              image={currentImage}
              disabled={busy}
            />
            <span className="label">LED</span>
            <div className="field info">
              <LedLegend />
              <span>
                Keeps your patches; the module answers only with its LED.
              </span>
            </div>
          </>
        )}
      </div>

      <div className="actions">
        <button
          type="button"
          className="primary"
          disabled={busy || blocker !== null}
          onClick={() => void flash()}
        >
          Flash firmware
        </button>
        {blocker && !busy && <span className="info">{blocker}</span>}
        {route === 'icsp' && (
          <button
            type="button"
            className="secondary"
            disabled={busy || !getSerial() || monitorHoldsUno}
            onClick={() => void wipeEeprom()}
          >
            Erase EEPROM
          </button>
        )}
      </div>

      {status && (
        <div className={`status ${status.kind}`}>
          {status.total ? (
            <div className="bar">
              <div
                style={{
                  width: `${(100 * (status.done ?? 0)) / status.total}%`,
                }}
              />
            </div>
          ) : null}
          <span>
            {status.kind === 'ok' ? '✅ ' : status.kind === 'error' ? '✕ ' : ''}
            {status.text}
            {status.total
              ? ` ${status.done}/${status.total}`
              : status.kind === 'busy'
                ? '…'
                : ''}
          </span>
          {busy && route === 'midi' && status.total ? (
            <span className="led-now">
              <LedDot code={expectedLed(status.done ?? 0, status.total)} />{' '}
              module LED now:{' '}
              {LED_NAME[expectedLed(status.done ?? 0, status.total)]}
            </span>
          ) : null}
        </div>
      )}
      {midiStep && route === 'midi' && !busy && (
        <MidiFlashGuide
          step={midiStep}
          admin={admin}
          onSend={() => void sendMidi()}
          onStep={setMidiStep}
          onDone={() => {
            if (midiSent.current) saveOnModule(midiSent.current)
            midiSent.current = null
            setMidiStep(null)
            setStatus({ kind: 'ok', text: 'Firmware updated.' })
          }}
        />
      )}
    </Panel>
  )
}
