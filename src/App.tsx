import React, { lazy, Suspense, useEffect, useState } from 'react'
import { useSnapshot } from 'valtio'
import Channel from './channel'
import { state } from './context'
import Dropdown from './dropdown'
import { PlayModeEnum } from './enums'
import logo from './logo.png'
import Midi from './midi'
import Patch from './patch'
import Sequencer from './sequencer'
import InstrumentCard from './instrument-card'
import { openSharedLinkOnce, ShareNotice } from './share-notice'
import Slider from './slider'
import { InternalTab, isManualPage, isSystemPage, MANUAL_PATH, SYSTEM_PATH, useInternalTab } from './use-hash-view'
import './styles.sass'

// Lazy so they stay out of the editor bundle until their hash is opened.
const Monitor = lazy(() => import('./monitor'))
const FirmwareFlasher = lazy(() => import('./flasher/FirmwareFlasher'))
const SystemPage = lazy(() => import('./flasher/SystemPage'))

const Header = () => {
  return (
    <div className="two-cols">
      <div className="col">
        <img alt="" style={{ filter: 'invert(1)' }} src={logo} height="80px" />
      </div>
      <div className="col">
        <h3 style={{ textAlign: 'right' }}>CV-2612 Editor</h3>
      </div>
    </div>
  )
}

const Settings = () => {
  return (
    <div className="four-cols">
      <div className="col">
        <Dropdown id="pm" />
        <Dropdown id="rc" />
      </div>
      <div className="col">
        <Slider id="tr" />
        <Slider id="vs" />
      </div>
      <div className="col">
        <Slider id="tu" />
        <Dropdown
          id="qz"
          hint="Snaps the pitch CV to the selected scale. Quantization happens before transpose, so the Transpose setting rotates the scale and picks the key."
        />
      </div>
      <div className="col">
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
  programmer: 'Programmer',
} as const
type Tab = keyof typeof TAB_LABEL
// public tabs have a path, so they can be shared; internal ones live under a hash
const TAB_PATH: Partial<Record<Tab, string>> = { editor: '/', system: SYSTEM_PATH, manual: MANUAL_PATH }

const App = () => {
  const snap = useSnapshot(state)
  const internal = useInternalTab()
  const [tab, setTab] = useState<Tab>(isSystemPage() ? 'system' : isManualPage() ? 'manual' : (internal ?? 'editor'))
  useEffect(() => {
    if (internal) setTab(internal)
  }, [internal])
  useEffect(openSharedLinkOnce, [])

  // one tab bar everywhere: Editor | System, plus the internal tabs under their hash
  const tabs: Tab[] = internal ? ['editor', 'system', 'manual', 'monitor', 'programmer'] : ['editor', 'system', 'manual']
  const activeView: Tab = tabs.includes(tab) ? tab : 'editor'
  const open = (v: Tab) => {
    setTab(v)
    // the URL follows the public tabs so /system can be shared; hashes stay as they are
    const path = TAB_PATH[v]
    if (path) history.replaceState(null, '', path + location.hash)
  }

  return (
    <>
      <Header />
      <ShareNotice />
      <InstrumentCard />
      <nav className="view-tabs">
        {tabs.map((v) => (
          <a
            href={TAB_PATH[v] ?? `#${v}`}
            key={v}
            className={activeView === v ? 'active' : ''}
            onClick={(ev) => {
              ev.preventDefault()
              open(v)
            }}
          >
            {TAB_LABEL[v]}
          </a>
        ))}
      </nav>
      <div style={{ display: activeView === 'editor' ? undefined : 'none' }}>
        <Midi />
        <br />
        <Settings />
        {snap.settings.pm === PlayModeEnum.SEQ && <Sequencer />}
        <Patch />
        <br />
        <Channel />
      </div>
      {activeView === 'manual' && (
        <iframe className="manual-frame" title="Manual" src={`/manual.html${isManualPage() ? location.hash : ''}`} />
      )}
      {activeView === 'system' && (
        <Suspense fallback={null}>
          <SystemPage />
        </Suspense>
      )}
      {internal && (
        <Suspense fallback={null}>
          {/* both stay mounted: the Monitor keeps its serial link across tab switches */}
          <Monitor visible={activeView === 'monitor'} />
          <div style={{ display: activeView === 'programmer' ? undefined : 'none' }}>
            <FirmwareFlasher internal />
          </div>
        </Suspense>
      )}
    </>
  )
}

export default App
