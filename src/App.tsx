import React, { lazy, Suspense, useState } from 'react'
import { useSnapshot } from 'valtio'
import Channel from './channel'
import { state } from './context'
import Dropdown from './dropdown'
import { PlayModeEnum } from './enums'
import logo from './logo.png'
import Midi from './midi'
import Patch from './patch'
import Sequencer from './sequencer'
import Slider from './slider'
import { ADMIN_HASH, isSystemPage, SYSTEM_PATH, takeLegacyAdminTab, useAdmin } from './use-hash-view'
import './styles.sass'

// Lazy so they stay out of the editor bundle until their tab is opened.
const Monitor = lazy(() => import('./monitor'))
const SystemPage = lazy(() => import('./flasher/SystemPage'))

// before the first render: old #programmer / #monitor links land on #admin
const LEGACY_TAB = takeLegacyAdminTab()

const Header = ({ admin }: { admin: boolean }) => {
  return (
    <div className="two-cols">
      <div className="col">
        <img alt="" style={{ filter: 'invert(1)' }} src={logo} height="80px" />
      </div>
      <div className="col">
        <h3 style={{ textAlign: 'right' }}>
          CV-2612 Editor
          {admin && (
            <span className="admin-badge" title="workshop tools: remove #admin from the URL to leave">
              ADMIN
            </span>
          )}
        </h3>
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
  monitor: 'Monitor',
} as const
type Tab = keyof typeof TAB_LABEL

const App = () => {
  const snap = useSnapshot(state)
  const [tab, setTab] = useState<Tab>(LEGACY_TAB ?? (isSystemPage() ? 'system' : 'editor'))
  const admin = useAdmin(setTab)

  // one tab bar everywhere: Editor | System, plus the Monitor in admin mode
  const tabs: Tab[] = admin ? ['editor', 'system', 'monitor'] : ['editor', 'system']
  const activeView: Tab = tabs.includes(tab) ? tab : 'editor'
  const open = (v: Tab) => {
    setTab(v)
    // the URL follows the public tabs so /system can be shared; #admin stays as it is
    if (v === 'editor' || v === 'system')
      history.replaceState(null, '', (v === 'system' ? SYSTEM_PATH : '/') + location.hash)
  }

  return (
    <>
      <Header admin={admin} />
      <nav className="view-tabs">
        {tabs.map((v) => (
          <a
            href={v === 'system' ? SYSTEM_PATH : v === 'editor' ? '/' : ADMIN_HASH}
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
      {activeView === 'system' && (
        <Suspense fallback={null}>
          <SystemPage admin={admin} />
        </Suspense>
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
