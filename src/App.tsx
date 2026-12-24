import React, { lazy, Suspense, useEffect, useRef, useState } from 'react'
import { useSnapshot } from 'valtio'
import Channel from './channel'
import { state } from './context'
import Dropdown from './dropdown'
import { PlayModeEnum } from './enums'
import MidiOutputSelect, { MidiAccessError } from './flasher/MidiOutputSelect'
import InstrumentBar from './instrument-bar'
import InstrumentCard from './instrument-card'
import Midi from './midi'
import Modulation from './modulation'
import Patch, { LiveBadge } from './patch'
import PatchCard from './patch-card'
import { RescueNotice } from './rescue-notice'
import SceneCard from './scene-card'
import { SendCutNotice } from './send-cut-notice'
import Sequencer from './sequencer'
import { openSharedLinkOnce, ShareNotice } from './share-notice'
import Slider from './slider'
import { StorageNotice } from './storage-notice'
import { inertIf, TabNotice, useReadOnly } from './tab-notice'
import { TooltipLayer } from './tooltip'
import {
  ADMIN_HASH,
  isManualPage,
  isSetupPage,
  MANUAL_FILE,
  MANUAL_PATH,
  manualSectionUrl,
  SETUP_PATH,
  takeLegacyAdminTab,
  useAdmin,
} from './use-hash-view'
import { keyScope, viewUi } from './view-keys'
import './styles.sass'

// Lazy so they stay out of the editor bundle until their tab is opened.
const Monitor = lazy(() => import('./monitor/Monitor'))
const SystemPage = lazy(() => import('./flasher/SystemPage'))

// before the first render: old #programmer / #monitor links land on #admin
const LEGACY_TAB = takeLegacyAdminTab()

// the brand mark from the panel drawing; the tutorial uses the same file
const LOGO_FILE = '/logo.svg'

// on the operators' four columns: notes in, pitch, pitch shaping, levels
const Settings = () => {
  return (
    <div className="four-cols">
      <div className="col">
        <Dropdown id="pm" />
        <Slider
          id="sp"
          dataTitle="Spread: voices on the same note detune up to ± this many cents (0 = off)"
        />
        <Dropdown id="rc" />
      </div>
      <div className="col">
        <Slider id="tr" />
        <Slider id="tu" />
      </div>
      <div className="col">
        <Dropdown
          id="qz"
          hint="Snaps the pitch CV to the selected scale. Quantization happens before transpose, so the Transpose setting rotates the scale and picks the key."
        />
        <Slider
          id="pbu"
          mirror="pbd"
          label="pb"
          dataTitle="Pitch Bend range, up and down (semitones)"
        />
      </div>
      <div className="col">
        <Slider id="vs" />
        <Slider id="lb" />
      </div>
    </div>
  )
}

const TAB_LABEL = {
  editor: 'Editor',
  system: 'Setup',
  manual: 'Manual',
  monitor: 'Monitor',
} as const
type Tab = keyof typeof TAB_LABEL
// public tabs have a path, so they can be shared; the Monitor lives under #admin
const TAB_PATH: Partial<Record<Tab, string>> = {
  editor: '/',
  system: SETUP_PATH,
  manual: MANUAL_PATH,
}
const SOURCE_URL = 'https://github.com/tercerbrazo/cv2612_editor'

// one row: work areas on the left; the MIDI output, the manual and the source on the right
const Header = ({
  admin,
  areas,
  active,
  open,
  readOnly,
}: {
  admin: boolean
  areas: Tab[]
  active: Tab
  open: (v: Tab) => void
  readOnly: boolean
}) => {
  const link = (v: Tab) => (
    <a
      href={TAB_PATH[v] ?? ADMIN_HASH}
      key={v}
      data-view={v}
      className={active === v ? 'active' : undefined}
      aria-current={active === v ? 'page' : undefined}
      onClick={(ev) => {
        ev.preventDefault()
        open(v)
      }}
    >
      {TAB_LABEL[v]}
    </a>
  )
  return (
    <header className="app-header">
      <img className="logo" alt="CV2612 Editor" src={LOGO_FILE} />
      {admin && (
        <span
          className="admin-badge"
          title="workshop tools: remove #admin from the URL to leave"
        >
          ADMIN
        </span>
      )}
      <nav className="view-tabs" aria-label="Work areas">
        {areas.map(link)}
      </nav>
      <div className="header-global">
        <span {...keyScope('settings')} {...inertIf(readOnly)}>
          <MidiOutputSelect />
        </span>
        <nav aria-label="Help and source">
          {link('manual')}
          <a
            href={SOURCE_URL}
            target="_blank"
            rel="noopener noreferrer"
            aria-label="GitHub (opens in a new tab)"
          >
            GitHub ↗
          </a>
        </nav>
      </div>
    </header>
  )
}

const App = () => {
  const snap = useSnapshot(state)
  const [tab, setTab] = useState<Tab>(
    LEGACY_TAB ??
      (isSetupPage() ? 'system' : isManualPage() ? 'manual' : 'editor'),
  )
  const admin = useAdmin(setTab)
  const readOnly = useReadOnly()
  useEffect(openSharedLinkOnce, [])
  // fixed at load: a src that followed the URL would reload the manual on every section change
  const manualFrame = useRef<HTMLIFrameElement>(null)
  const [manualSrc, setManualSrc] = useState(
    () =>
      `${MANUAL_FILE}${isManualPage() && location.hash !== ADMIN_HASH ? location.hash : ''}`,
  )
  useEffect(() => {
    const onMessage = (e: MessageEvent) => {
      if (e.origin !== location.origin) return
      const url = manualSectionUrl(
        location.pathname,
        location.hash,
        e.data?.manualSection,
      )
      if (url) history.replaceState(null, '', url)
    }
    // a section link pasted while already on /manual is a same-document hash change: pass it in
    const onHash = () => {
      const frame = manualFrame.current?.contentWindow
      if (
        frame &&
        manualSectionUrl(location.pathname, '', location.hash) &&
        frame.location.hash !== location.hash
      )
        frame.location.hash = location.hash
    }
    window.addEventListener('message', onMessage)
    window.addEventListener('hashchange', onHash)
    return () => {
      window.removeEventListener('message', onMessage)
      window.removeEventListener('hashchange', onHash)
    }
  }, [])

  // work areas in the header: Editor | Setup, plus the Monitor in admin mode; Manual sits on the right
  const areas: Tab[] = admin
    ? ['editor', 'system', 'monitor']
    : ['editor', 'system']
  const activeView: Tab =
    tab === 'manual' || areas.includes(tab) ? tab : 'editor'
  viewUi.shown = activeView
  // Setup mounts on first visit and then stays: a flash runs on past a tab switch
  const [systemSeen, setSystemSeen] = useState(false)
  if (activeView === 'system' && !systemSeen) setSystemSeen(true)
  const open = (v: Tab) => {
    setTab(v)
    // the URL follows the public tabs so they can be shared; #admin stays, a manual section does not
    const path = TAB_PATH[v]
    if (path)
      history.replaceState(
        null,
        '',
        path + (location.hash === ADMIN_HASH ? ADMIN_HASH : ''),
      )
  }
  // in-app link to a tutorial section: the frame mounts with the tab, so it starts there, no reload
  const openManualAt = (section: string) => {
    setManualSrc(MANUAL_FILE + section)
    open('manual')
    history.replaceState(null, '', MANUAL_PATH + section)
  }

  return (
    <>
      <Header
        admin={admin}
        areas={areas}
        active={activeView}
        open={open}
        readOnly={readOnly}
      />
      <MidiAccessError />
      <LiveBadge toEditor={() => open('editor')} />
      <RescueNotice />
      <StorageNotice />
      <TabNotice />
      <SendCutNotice />
      <ShareNotice editorShown={activeView === 'editor'} />
      <TooltipLayer />
      <InstrumentCard />
      <PatchCard />
      <SceneCard />
      <div
        style={{ display: activeView === 'editor' ? undefined : 'none' }}
        {...keyScope('editor')}
        {...inertIf(readOnly)}
      >
        <section className="panel midi-panel" {...keyScope('settings')}>
          <Midi />
        </section>
        <section className="panel module" {...keyScope('settings')}>
          <nav className="section-bar">
            <span>Module</span>
          </nav>
          <h4 className="subhead">Global</h4>
          <Settings />
          <h4 className="subhead">
            Modulation
            <a
              className="help"
              href={`${MANUAL_PATH}#mod`}
              onClick={(ev) => {
                ev.preventDefault()
                openManualAt('#mod')
              }}
              title="How X, Y and Z modulate, in the manual"
            >
              ?
            </a>
          </h4>
          <Modulation />
          {snap.settings.pm === PlayModeEnum.SEQ && <Sequencer />}
        </section>
        <section className="panel patch">
          <Patch />
        </section>
        <section className="panel instrument">
          <InstrumentBar />
          <Channel />
        </section>
      </div>
      {activeView === 'manual' && (
        <iframe
          ref={manualFrame}
          className="manual-frame"
          title="Manual"
          src={manualSrc}
        />
      )}
      {systemSeen && (
        <div
          style={{ display: activeView === 'system' ? undefined : 'none' }}
          {...keyScope('system')}
          {...inertIf(readOnly)}
        >
          <Suspense fallback={null}>
            <SystemPage admin={admin} />
          </Suspense>
        </div>
      )}
      {admin && (
        <Suspense fallback={null}>
          {/* stays mounted: the Monitor keeps its serial link across tab switches */}
          <Monitor visible={activeView === 'monitor'} />
        </Suspense>
      )}
    </>
  )
}

export default App
