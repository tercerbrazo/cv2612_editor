import React, { lazy, Suspense, useEffect, useRef, useState } from 'react'
import { proxy, useSnapshot } from 'valtio'
import { BugReportDialog } from './bug-report'
import Channel from './channel'
import { state } from './context'
import Dropdown from './dropdown'
import { PlayModeEnum } from './enums'
import { FwGateNotice } from './fw-gate-notice'
import InstrumentBar from './instrument-bar'
import InstrumentCard from './instrument-card'
import { LangSwitch, langUi } from './lang-switch'
import Midi from './midi'
import Modulation, { MorphOptions } from './modulation'
import { MoreMenu } from './more-menu'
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
  isSystemPage,
  MANUAL_FILE,
  MANUAL_PATH,
  manualSectionUrl,
  SYSTEM_PATH,
  takeLegacyAdminTab,
  useAdmin,
} from './use-hash-view'
import { BUG_QUERY, EDITOR_REPO, FIRMWARE_REPO } from './utils/bugReport'
import { changelogUrl, docFile } from './utils/lang'
import { VERSION } from './utils/version.gen'
import { keyScope, viewUi } from './view-keys'
import './styles.sass'

// Lazy so they stay out of the editor bundle until their tab is opened.
const Monitor = lazy(() => import('./monitor/Monitor'))
const SystemPage = lazy(() => import('./flasher/SystemPage'))

// before the first render: old #programmer / #monitor links land on #admin
const LEGACY_TAB = takeLegacyAdminTab()

// the brand mark from the panel drawing; the tutorial uses the same file
const LOGO_FILE = '/logo.svg'
// /?bug (the release notes' link) opens the bug report on load
const bugUi = proxy({
  open: new URLSearchParams(location.search).has(BUG_QUERY),
})
// the panel's own CV2612 lettering, cut from the manual's panel drawing
const NAME_FILE = '/cv2612-name.svg'
const APP_NAME = 'CV2612'

// on the operators' four columns: notes in, pitch, pitch shaping, levels
const Settings = () => {
  return (
    <div className="four-cols">
      <div className="col">
        <Dropdown id="pm" />
        <Slider
          id="sp"
          dataTitle="Spread: thickens the sound. Voices on the same note detune against each other, the outer ones up to ± this many cents. Heard in MONO, DUO, TRIO, CHORD and SEQ chords; 0 = off."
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
  system: 'System',
  manual: 'Manual',
  monitor: 'Monitor',
} as const
type Tab = keyof typeof TAB_LABEL
// public tabs have a path, so they can be shared; the Monitor lives under #admin
const TAB_PATH: Partial<Record<Tab, string>> = {
  editor: '/',
  system: SYSTEM_PATH,
  manual: MANUAL_PATH,
}

// the tutorial section the URL names, if the URL is the tutorial's
const manualAt = () =>
  isManualPage() && location.hash !== ADMIN_HASH ? location.hash : ''
// logo left, work areas centred, ES|EN and the ☰ menu right (Manual in it; Monitor too for admin)
const BugReportHost = () => {
  const { open } = useSnapshot(bugUi)
  if (!open) return null
  const close = () => {
    bugUi.open = false
    const url = new URL(location.href)
    url.searchParams.delete(BUG_QUERY)
    history.replaceState(history.state, '', url)
  }
  return <BugReportDialog onClose={close} />
}

const Header = ({
  admin,
  active,
  open,
}: {
  admin: boolean
  active: Tab
  open: (v: Tab) => void
}) => {
  const { lang } = useSnapshot(langUi)
  const away = (href: string, label: string) => (
    <a
      href={href}
      key={label}
      role="menuitem"
      tabIndex={-1}
      target="_blank"
      rel="noreferrer"
    >
      {label}
    </a>
  )
  const link = (v: Tab, menuItem = false) => (
    <a
      href={TAB_PATH[v] ?? ADMIN_HASH}
      key={v}
      data-view={v}
      role={menuItem ? 'menuitem' : undefined}
      tabIndex={menuItem ? -1 : undefined}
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
      <div className="header-start">
        <span className="brand">
          <img className="logo" alt="Tercer Brazo" src={LOGO_FILE} />
          <span className="brand-rule" aria-hidden="true" />
          <span className="app-name">
            <img className="name" alt={APP_NAME} src={NAME_FILE} />
            <a
              className="app-version"
              href={changelogUrl(undefined, lang)}
              target="_blank"
              rel="noreferrer"
              title="What changed in each version"
            >
              {VERSION}
            </a>
          </span>
        </span>
        {admin && (
          <span
            className="admin-badge"
            title="workshop tools: remove #admin from the URL to leave"
          >
            ADMIN
          </span>
        )}
      </div>
      <nav className="view-tabs" aria-label="Work areas">
        {AREAS.map((v) => link(v))}
      </nav>
      <div className="header-end">
        <LangSwitch />
        <MoreMenu label="Menu" active={active === 'monitor'}>
          {link('manual', true)}
          {away(changelogUrl(undefined, lang), 'Release notes')}
          <button
            type="button"
            role="menuitem"
            tabIndex={-1}
            data-ui="bug-report"
            onClick={() => (bugUi.open = true)}
          >
            Report a bug
          </button>
          {away(EDITOR_REPO, 'Editor source on GitHub')}
          {away(FIRMWARE_REPO, 'Firmware source on GitHub')}
          {admin && link('monitor', true)}
        </MoreMenu>
      </div>
    </header>
  )
}
// centred in the header; Manual and Monitor sit on its right
const AREAS: Tab[] = ['editor', 'system']

const App = () => {
  const snap = useSnapshot(state)
  const [tab, setTab] = useState<Tab>(
    LEGACY_TAB ??
      (isSystemPage() ? 'system' : isManualPage() ? 'manual' : 'editor'),
  )
  const admin = useAdmin(setTab)
  const readOnly = useReadOnly()
  useEffect(openSharedLinkOnce, [])
  // fixed at load: a src that followed the URL would reload the manual on every section change
  const manualFrame = useRef<HTMLIFrameElement>(null)
  const { lang } = useSnapshot(langUi)
  const [manualSrc, setManualSrc] = useState(
    () => `${docFile(MANUAL_FILE, lang)}${manualAt()}`,
  )
  // another language reloads the tutorial at the section it shows
  useEffect(() => {
    setManualSrc(`${docFile(MANUAL_FILE, lang)}${manualAt()}`)
  }, [lang])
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

  const tabs: Tab[] = admin
    ? [...AREAS, 'manual', 'monitor']
    : [...AREAS, 'manual']
  const activeView: Tab = tabs.includes(tab) ? tab : 'editor'
  viewUi.shown = activeView
  // System mounts on first visit and then stays: a flash runs on past a tab switch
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
    setManualSrc(docFile(MANUAL_FILE, lang) + section)
    open('manual')
    history.replaceState(null, '', MANUAL_PATH + section)
  }

  return (
    <>
      <Header admin={admin} active={activeView} open={open} />
      <BugReportHost />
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
        <FwGateNotice />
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
              title="How X, Y and Z modulate, in the tutorial"
            >
              ?
            </a>
          </h4>
          <Modulation />
          <MorphOptions
            help={
              <a
                className="help"
                href={`${MANUAL_PATH}#morph-options`}
                onClick={(ev) => {
                  ev.preventDefault()
                  openManualAt('#morph-options')
                }}
                title="How the knob blends the four scenes, in the tutorial"
              >
                ?
              </a>
            }
          />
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
