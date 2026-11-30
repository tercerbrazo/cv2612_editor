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
import { useHashView } from './use-hash-view'
import './styles.sass'

// Lazy so they stay out of the editor bundle until their hash is opened.
const Monitor = lazy(() => import('./monitor'))
const FirmwareFlasher = lazy(() => import('./flasher/FirmwareFlasher'))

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

const BENCH_TAB = { monitor: 'Monitor', programmer: 'Programmer' } as const

const App = () => {
  const snap = useSnapshot(state)
  const hashView = useHashView()
  const [tab, setTab] = useState<'editor' | 'bench'>('editor')

  if (hashView === 'firmware')
    return (
      <>
        <Header title="CV-2612 Firmware" link={{ href: '/', label: '← Editor' }} />
        <Suspense fallback={null}>
          <FirmwareFlasher internal={false} />
        </Suspense>
      </>
    )

  // the bench tab exists only under its hash; a stale tab falls back to editor
  const bench = hashView === 'monitor' || hashView === 'programmer' ? hashView : null
  const activeView = bench ? tab : 'editor'

  return (
    <>
      <Header title="CV-2612 Editor" link={{ href: '#firmware', label: 'Firmware' }} />
      {bench && (
        <nav className="view-tabs">
          {(['editor', 'bench'] as const).map((v) => (
            <a
              href="/"
              key={v}
              className={tab === v ? 'active' : ''}
              onClick={(ev) => {
                ev.preventDefault()
                setTab(v)
              }}
            >
              {v === 'editor' ? 'Editor' : BENCH_TAB[bench]}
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
      {bench === 'monitor' && (
        <Suspense fallback={null}>
          {/* Monitor stays mounted so the serial connection survives tab switches */}
          <Monitor visible={activeView === 'bench'} />
        </Suspense>
      )}
      {bench === 'programmer' && activeView === 'bench' && (
        <Suspense fallback={null}>
          <FirmwareFlasher internal />
        </Suspense>
      )}
    </>
  )
}

export default App
