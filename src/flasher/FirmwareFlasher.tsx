import React, { useEffect, useRef, useState } from 'react'
import { snapshot, useSnapshot } from 'valtio'
import { DEFAULT_BANK_IDS, state } from '../context'
import { saveTarget, useFwTarget } from '../fwTargetStore'
import { langUi } from '../lang-switch'
import MidiIO from '../midi-io'
import { fwSeen } from '../monitor/fwSeen'
import { holdReload } from '../utils/appUpdate'
import { BOARD_BOD_MV } from '../utils/bootProtocol.gen.ts'
import { bugReportUrl } from '../utils/bugReport'
import { errorText } from '../utils/errorText'
import { isTargetVersion } from '../utils/fwTarget'
import {
  type ChipState,
  type EepromMode,
  flashFirmware,
  IspError,
  type ModuleReport,
  readModule,
  resetEeprom,
} from '../utils/ispFlasher'
import { changelogUrl } from '../utils/lang'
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
  UNO_BOOT_BAUD,
} from '../utils/serialBridge'
import { flashUno } from '../utils/unoLoader'
import { VERSION } from '../utils/version.gen'
import { BankError, bankIds, bankSummary, withUserBank } from './bank'
import { moduleLayout, resetOf, resetText as resetTextOf } from './downgrade'
import {
  appOnly,
  type Catalog,
  type FirmwareEntry,
  flashedTarget,
  type Image,
  imageFromHex,
  isRelease,
  loadBootloader,
  loadCatalog,
  loadImage,
  loadUnoSketch,
  publicFirmwares,
  withBootloader,
} from './firmwareCatalog'
import InterfaceTest from './InterfaceTest'
import LedDot, { LED_NAME, LedLegend } from './LedDot'
import MidiFlashGuide, { type MidiStep } from './MidiFlashGuide'
import MidiOutputSelect from './MidiOutputSelect'
import { type OnModule, recordFlash } from './onModule'
import { onModule, saveOnModule } from './onModuleStore'
import Panel from './Panel'
import { flashLabel, ROUTE_LABEL, type Route } from './routes'
import './flasher.sass'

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

const ROUTE_TITLE: Record<Route, string> = {
  midi: 'Module in use — update over MIDI',
  icsp: 'New module or recovery — program over ICSP',
}
// said only while no reset warning shows
const MIDI_KEEPS = 'Keeps patches, settings and calibration.'
const ROUTE_WHEN: Record<Route, string> = {
  midi: 'The module already runs CV2612 firmware and lights up when powered.',
  icsp: 'A module that was never programmed, or one MIDI no longer reaches. Needs an Arduino Uno on the ICSP header.',
}
const ROUTE_INFO: Record<Route, string> = {
  icsp: `Uno with the programmer sketch on the module's ICSP header · ${BRIDGE_BAUD} baud`,
  midi: "MIDI interface into the module's MIDI IN · 31250 baud",
}
const EEPROM_LABEL: Record<EepromMode, string> = {
  keep: 'Keep everything',
  reset: 'Reset patches and settings to factory',
}
const RESET_UNTICKED = 'tick the box above to accept the reset to factory'
export const CALIBRATION_KEPT =
  'Calibration is always kept. To change it, recalibrate (Calibrate rests).'

// what a failed ICSP run left in the module, as the user can act on it
const AFTER_FAILURE: Record<ChipState, string> = {
  untouched: 'Nothing on the module changed.',
  bootloader:
    'The MIDI bootloader is in place: the module powers up blue. Finish with "Module in use — update over MIDI", or flash again here.',
  app: 'The new firmware runs; a last step did not finish: flash again here to complete it.',
  'needs-icsp':
    'The module has no working firmware now: flash again here (MIDI cannot reach it).',
}

// admin (#admin): .hex files, dev builds, the no-bootloader option. Public (/system):
// releases on both paths, with the MIDI output chosen once for the page (ownMidiOutput = false).
export default function FirmwareFlasher({
  admin,
  ownMidiOutput = true,
}: {
  admin: boolean
  ownMidiOutput?: boolean
}) {
  const routes: Route[] = ['midi', 'icsp']
  const [route, setRoute] = useState<Route>('midi')
  // over MIDI users only get releases that reach the bootloader by themselves: an older
  // one would be a downgrade that then needs the button at power-up
  const reachable = (f: FirmwareEntry) => route === 'icsp' || f.autoEnter
  const offer = (all: FirmwareEntry[]) =>
    admin ? all : publicFirmwares(all.filter(reachable))
  const [catalog, setCatalog] = useState<Catalog | null>(null)
  const [source, setSource] = useState<Source | null>(null)
  const [withBoot, setWithBoot] = useState(true)
  const [eeprom, setEeprom] = useState<EepromMode>('keep')
  const [status, setStatus] = useState<Status | null>(null)
  const [report, setReport] = useState<ModuleReport | null>(null)
  const [, setTick] = useState(0)
  const [midiSeconds, setMidiSeconds] = useState<number | null>(null)
  const [midiStep, setMidiStep] = useState<MidiStep | null>(null)
  const [bankError, setBankError] = useState<string | null>(null)
  const [imageError, setImageError] = useState<string | null>(null)
  const [acceptedReset, setAcceptedReset] = useState<string | null>(null)
  const snap = useSnapshot(state)
  const seen = useSnapshot(fwSeen)
  const { lang } = useSnapshot(langUi)
  const lastFlash = useSnapshot(onModule).record?.firmware ?? null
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
  useEffect(() => {
    loadCatalog()
      .then(setCatalog)
      .catch((e) => setStatus({ kind: 'error', text: errorText(e) }))
  }, [])
  // the first this page offers (public: the newest stable), unless the pick is still offered
  // biome-ignore lint/correctness/useExhaustiveDependencies: offer depends on admin and route
  useEffect(() => {
    const list = offer(catalog?.firmwares ?? [])
    setSource((s) =>
      s?.kind === 'file' || (s && list.some((f) => f.id === s.id))
        ? s
        : list[0]
          ? { kind: 'release', id: list[0].id }
          : null,
    )
  }, [catalog, route, admin])

  const releases = offer(catalog?.firmwares ?? [])
  const entry: FirmwareEntry | undefined =
    source?.kind === 'release'
      ? releases.find((f) => f.id === source.id)
      : undefined
  const outputs = MidiIO.getOutputs()
  const midiOutId = MidiIO.getMidiOutId()
  const monitorHoldsUno = bridgeOwner() === 'monitor'

  const all = catalog?.firmwares ?? []
  // a release's layout is the catalog's word; a .hex stamps its version only, so it has none
  const picked =
    source?.kind === 'file'
      ? { key: `file ${source.name}`, magic: null }
      : entry
        ? { key: entry.id, magic: entry.eepromMagic }
        : null
  const reset =
    picked && !(route === 'icsp' && eeprom === 'reset')
      ? resetOf(
          picked.magic,
          moduleLayout(all, {
            icsp: report && { magic: report.magic, app: report.app },
            telemetry: seen.version,
            lastFlash,
          }),
          // unknown module: judged against what this page offers
          releases,
        )
      : null
  const resetText = reset && resetTextOf(reset)
  // the tick holds for this image, route and reason only
  const keepsMemory = resetText === null
  const resetKey = resetText && `${picked?.key} ${route} ${resetText}`
  const resetPending = resetKey !== null && acceptedReset !== resetKey

  const blocker =
    !releases.length && !admin
      ? `no firmware for ${ROUTE_LABEL[route]} has been released yet`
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
                  : resetPending
                    ? RESET_UNTICKED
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
  // the record and the firmware the editor then speaks to, saved together
  const flashed = ({ image, names }: Flashable): (() => void) => {
    const record = recordOf({ image, names })
    const version = flashedTarget(image, entry)
    return () => {
      saveOnModule(record)
      saveTarget(isTargetVersion(version) ? version : null, 'flash')
    }
  }
  // a MIDI flash counts once the user confirms the green LED
  const midiSent = useRef<(() => void) | null>(null)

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
  // every write of a firmware starts here: nothing goes out past an unticked reset warning
  const acceptedFlash = async (): Promise<Flashable> => {
    if (resetPending) throw new Error(RESET_UNTICKED)
    return currentFlash()
  }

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
      // a tick given to another file of the same name does not carry over
      setAcceptedReset(null)
      setStatus(null)
    } catch (e) {
      setStatus({ kind: 'error', text: `${file.name}: ${errorText(e)}` })
    }
  }

  const withUno = async <T,>(
    fn: (port: SerialPortLike) => Promise<T>,
    baud = BRIDGE_BAUD,
  ): Promise<T> => {
    if (!claimBridge('programmer'))
      throw new Error('the Monitor holds the Uno: disconnect it first')
    try {
      const port = await openBridgePort(baud)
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
    setReport(null)
    try {
      setStatus({ kind: 'ok', text: await fn(progress) })
    } catch (e) {
      setStatus({
        kind: 'error',
        text:
          e instanceof IspError
            ? `${errorText(e)} ${AFTER_FAILURE[e.chip]}`
            : errorText(e),
      })
    }
  }

  // MIDI is one-way: enter, let the user confirm the blue LED, then send the pages
  // the image loads first: a failure must not leave the module waiting in the bootloader
  const enterMidi = () =>
    run('Asking the module to enter the bootloader', async () => {
      setMidiStep(null)
      await acceptedFlash()
      await enterBootloader(await openSysexOutput(midiOutId))
      setMidiStep('ask-blue')
      return 'Entry message sent: look at the module.'
    })

  const sendMidi = () =>
    run('Flashing over MIDI', async (progress) => {
      const flashable = await acceptedFlash()
      setMidiStep(null)
      const r = await sendFrames(
        await openSysexOutput(midiOutId),
        memToFrames(flashable.image.mem),
        (d, t) => progress(d, t),
      )
      midiSent.current = flashed(flashable)
      setMidiStep('ask-done')
      return `Firmware sent over MIDI (${r.frames} pages, ${r.seconds.toFixed(0)} s).`
    })

  const flash = () =>
    route === 'midi'
      ? enterMidi()
      : run(`Flashing over ${ROUTE_LABEL[route]}`, async (progress) => {
          if (!source || !catalog) throw new Error('pick a firmware')
          const flashable = await acceptedFlash()
          const { image } = flashable
          const boot = await loadBootloader(catalog)
          const img =
            withBoot || !admin
              ? withBootloader(image, boot)
              : appOnly(image, boot)
          const r = await withUno((port) =>
            flashFirmware(
              port,
              img.mem,
              (ph, d, t) => progress(d, t, ph),
              eeprom,
            ),
          )
          const fuse = `lfuse 0x${r.lfuseBefore.toString(16)}→0x${r.lfuseAfter.toString(16)}, hfuse 0x${r.hfuseBefore.toString(16)}→0x${r.hfuseAfter.toString(16)}, efuse 0x${r.efuseBefore.toString(16)}→0x${r.efuseAfter.toString(16)}`
          flashed(flashable)()
          const calibrate = r.calibrated
            ? ''
            : ' This module has no calibration yet: run Calibrate rests below.'
          return `Firmware flashed over ICSP (${r.pages} pages, ${r.seconds.toFixed(0)} s, ${
            r.bootloader ? 'with MIDI bootloader' : 'no bootloader'
          }, ${eeprom === 'keep' ? 'patches and settings kept' : 'patches and settings reset to factory'}, calibration kept, ${fuse}).${calibrate}`
        })

  const resetOnly = () =>
    run('Resetting patches and settings over ICSP', async (progress) => {
      await withUno((port) =>
        resetEeprom(port, (ph, d, t) => progress(d, t, ph)),
      )
      return 'Patches and settings reset: the factory bank loads at the next power-up. Calibration kept.'
    })

  const inspect = () =>
    run('Reading the module over ICSP', async (progress) => {
      setReport(null)
      const r = await withUno((port) =>
        readModule(port, (ph, d, t) => progress(d, t, ph)),
      )
      setReport(r)
      if (r.app !== null) saveTarget(r.appStamp?.version ?? null, 'read')
      return 'Module read: see the report below. Nothing was written.'
    })

  const loadSketch = () =>
    run('Loading the programmer sketch onto the Uno', async (progress) => {
      if (!catalog) throw new Error('the firmware catalog is not loaded')
      const sketch = await loadUnoSketch(catalog)
      const r = await withUno(
        (port) => flashUno(port, sketch, (ph, d, t) => progress(d, t, ph)),
        UNO_BOOT_BAUD,
      )
      return `Programmer sketch loaded (${r.pages} pages): the Uno is ready to program the module.`
    })

  const target = useFwTarget()
  const sourceInfo =
    source?.kind === 'file'
      ? `${source.image.appBytes} B from ${source.name}${source.image.hasBootloader ? ' · carries its own bootloader' : ''}`
      : entry &&
        `${entry.bytes} B${entry.dev ? (isRelease(entry) ? ' · beta' : ' · development build') : ''}`

  return (
    <Panel id="firmware" title="Flash firmware">
      <div className="grid">
        <span className="label">Module</span>
        <div className="field paths" role="radiogroup" data-ui="flash-path">
          {routes.map((r) => (
            <label key={r} className={`path${route === r ? ' on' : ''}`}>
              <input
                type="radio"
                name="flash-path"
                checked={route === r}
                disabled={flashing}
                onChange={() => {
                  setRoute(r)
                  setMidiStep(null)
                  setReport(null)
                  setStatus(null)
                }}
              />
              <span className="path-title">{ROUTE_TITLE[r]}</span>
              <span className="info">
                {ROUTE_WHEN[r]}
                {r === 'midi' && (route !== 'midi' || keepsMemory)
                  ? ` ${MIDI_KEEPS}`
                  : ''}
              </span>
            </label>
          ))}
        </div>
        <span className="label">Route</span>
        <div className="field">
          <span className="info">
            {ROUTE_INFO[route]}
            {route === 'midi' &&
              midiSeconds !== null &&
              ` · ~${Math.round(midiSeconds)} s`}
          </span>
        </div>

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
                {f.dev && isRelease(f) ? `${f.label} · beta` : f.label}
              </option>
            ))}
          </select>
          {entry && (
            <span className="info">
              <a
                className="changelog"
                href={changelogUrl(entry.version, lang)}
                target="_blank"
                rel="noreferrer"
              >
                Changelog
              </a>
              <a
                className="changelog"
                data-ui="bug-report"
                href={bugReportUrl({
                  firmware: target.version,
                  editor: VERSION,
                })}
                target="_blank"
                rel="noreferrer"
              >
                Report a bug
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
                onChange={(ev) => {
                  void pickFile(ev.target.files?.[0])
                  // the same path again is a rebuilt file: it has to load too
                  ev.target.value = ''
                }}
              />
            </label>
          )}
          {sourceInfo && <span className="info">{sourceInfo}</span>}
        </div>
        <span className="label">Bank</span>
        <div className="field">
          <span className={bankError ? 'warn' : 'info'} data-ui="flash-bank">
            {bankSummary(snap.bank, DEFAULT_BANK_IDS)}
          </span>
        </div>
        {resetText && (
          <>
            <span />
            <div className="field" data-ui="flash-downgrade">
              <span className="warn">{resetText}</span>
              <label className="choice">
                <input
                  type="checkbox"
                  checked={!resetPending}
                  disabled={busy}
                  onChange={(ev) =>
                    setAcceptedReset(ev.target.checked ? resetKey : null)
                  }
                />
                Reset patches, settings and bindings to factory
              </label>
            </div>
          </>
        )}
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
            {admin && (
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
                  {!withBoot && (
                    <span className="warn">
                      without it the module can only be updated over ICSP
                    </span>
                  )}
                </div>
              </>
            )}
            <span className="label">Memory</span>
            <div className="field" data-ui="flash-eeprom">
              {(['keep', 'reset'] as const).map((m) => (
                <label key={m} className="choice">
                  <input
                    type="radio"
                    name="flash-eeprom"
                    checked={eeprom === m}
                    disabled={busy}
                    onChange={() => setEeprom(m)}
                  />
                  {EEPROM_LABEL[m]}
                </label>
              ))}
              <span className="info">{CALIBRATION_KEPT}</span>
            </div>
            <span className="label">Uno</span>
            <div className="field">
              <button
                type="button"
                className="plain"
                data-ui="load-uno-sketch"
                disabled={busy || !getSerial() || monitorHoldsUno || !catalog}
                onClick={() => void loadSketch()}
              >
                Load the programmer sketch onto the Uno
              </button>
              <span className="info">
                once per Uno, over its USB; then wire it to the module's ICSP
                header
              </span>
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
              <span data-ui="flash-led-note">
                {keepsMemory
                  ? 'Keeps your patches; the module answers only with its LED.'
                  : 'The module answers only with its LED.'}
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
          {flashLabel(route)}
        </button>
        {blocker && !busy && <span className="info">{blocker}</span>}
        {route === 'icsp' && (
          <>
            <button
              type="button"
              className="plain"
              data-ui="read-module"
              disabled={busy || !getSerial() || monitorHoldsUno}
              onClick={() => void inspect()}
            >
              Read module
            </button>
            <button
              type="button"
              className="secondary"
              data-ui="reset-eeprom-icsp"
              disabled={busy || !getSerial() || monitorHoldsUno}
              onClick={() => void resetOnly()}
            >
              Reset patches and settings only (no firmware)
            </button>
          </>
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
      {report && route === 'icsp' && <ModuleReportView r={report} />}
      {midiStep && route === 'midi' && !busy && (
        <MidiFlashGuide
          step={midiStep}
          admin={admin}
          onSend={() => void sendMidi()}
          onStep={setMidiStep}
          onDone={() => {
            midiSent.current?.()
            midiSent.current = null
            setMidiStep(null)
            setStatus({ kind: 'ok', text: 'Firmware updated.' })
          }}
        />
      )}
    </Panel>
  )
}

const hex2 = (v: number) => `0x${v.toString(16).padStart(2, '0')}`

// what Read module found, each line with what it means for the user
function ModuleReportView({ r }: { r: ModuleReport }) {
  const rows: [string, string, boolean][] = [
    ['Chip', `ATmega328PB (${r.signature})`, true],
    [
      'Clock',
      r.clockOk
        ? `16 MHz crystal (lfuse ${hex2(r.lfuse)})`
        : `not the crystal (lfuse ${hex2(r.lfuse)}): the firmware cannot run; flash over ICSP`,
      r.clockOk,
    ],
    ['Firmware', r.app ?? 'none: flash over ICSP', r.app !== null],
    [
      'MIDI bootloader',
      r.bootloader
        ? `${r.bootloader}${r.bootFuses ? '' : ' (not started at reset: flash over ICSP)'}`
        : 'none: updates need ICSP until it is flashed',
      r.bootloader !== null && r.bootFuses,
    ],
    [
      'Calibration',
      r.calibrated ? 'stored' : 'none: run Calibrate rests',
      r.calibrated,
    ],
    [
      'Patches and settings',
      r.patchesValid
        ? 'stored'
        : "not in this firmware's layout: the factory bank loads at power-up",
      r.patchesValid,
    ],
    [
      'Brown-out reset',
      r.brownOutOk
        ? `at ${BOARD_BOD_MV / 1000} V (efuse ${hex2(r.efuse)})`
        : `off (efuse ${hex2(r.efuse)}): a power cut can corrupt the memory; flash over ICSP`,
      r.brownOutOk,
    ],
    [
      'Fuses',
      `hfuse ${hex2(r.hfuse)} · efuse ${hex2(r.efuse)} · lock ${hex2(r.lock)} · chip erase ${r.eepromKept ? 'keeps' : 'clears'} the memory`,
      true,
    ],
  ]
  return (
    <dl className="module-report" data-ui="module-report">
      {rows.map(([k, v, good]) => (
        <React.Fragment key={k}>
          <dt>{k}</dt>
          <dd className={good ? 'ok' : 'warn'}>{v}</dd>
        </React.Fragment>
      ))}
    </dl>
  )
}
