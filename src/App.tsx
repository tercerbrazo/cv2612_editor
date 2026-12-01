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
import Slider from './slider'
import { InternalTab, isSystemPage, SYSTEM_PATH, useInternalTab } from './use-hash-view'
import './styles.sass'

// Lazy so they stay out of the editor bundle until their hash is opened.
const Monitor = lazy(() => import('./monitor'))
const FirmwareFlasher = lazy(() => import('./flasher/FirmwareFlasher'))
const SystemPage = lazy(() => import('./flasher/SystemPage'))

const Header = ({ title, link }: { title: string; link: { href: string; label: string } }) => {
  return (
    <div className="two-cols">
      <div className="col">
        <img alt="" style={{ filter: 'invert(1)' }} src={logo} height="80px" />
      </div>
      <div className="col">
        <h3 style={{ textAlign: 'right' }}>{title}</h3>
        <a className="header-link" href={link.href}>
          {link.label}
        </a>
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

const TAB_LABEL = { editor: 'Editor', monitor: 'Monitor', programmer: 'Programmer' } as const
type Tab = 'editor' | InternalTab

const App = () => {
  const snap = useSnapshot(state)
  const internal = useInternalTab()
  const [tab, setTab] = useState<Tab>(internal ?? 'editor')
  // the hash opens its tab; without a hash there are no internal tabs at all
  useEffect(() => setTab(internal ?? 'editor'), [internal])

  if (isSystemPage())
    return (
      <>
        <Header title="CV-2612 System" link={{ href: '/', label: '← Editor' }} />
        <Suspense fallback={null}>
          <SystemPage />
        </Suspense>
      </>
    )

  const activeView: Tab = internal ? tab : 'editor'

  return (
    <>
      <Header title="CV-2612 Editor" link={{ href: SYSTEM_PATH, label: 'System' }} />
      {internal && (
        <nav className="view-tabs">
          {(['editor', 'monitor', 'programmer'] as const).map((v) => (
            <a
              href={v === 'editor' ? '/' : `#${v}`}
              key={v}
              className={activeView === v ? 'active' : ''}
              onClick={(ev) => {
                ev.preventDefault()
                setTab(v)
              }}
            >
              {TAB_LABEL[v]}
            </a>
          ))}
        </nav>
      )}
      <div style={{ display: activeView === 'editor' ? undefined : 'none' }}>
        <Midi />
        <br />
        <Settings />
        {snap.settings.pm === PlayModeEnum.SEQ && <Sequencer />}
        <Patch />
        <br />
        <Channel />
      </div>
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
