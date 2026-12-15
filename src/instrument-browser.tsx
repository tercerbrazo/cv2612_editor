import * as zip from '@zip.js/zip.js'
import { BlobWriter, Uint8ArrayReader } from '@zip.js/zip.js'
import React, { useEffect } from 'react'
import { useSnapshot } from 'valtio'
import { PreviewButton } from './audio/PreviewButton'
import {
  assignFromChannel,
  assignFromLibrary,
  channelName,
  loadBackup,
  state,
} from './context'
import { importInstrumentFiles } from './import-instruments'
import { copyShareLink, ShareNotice, shareUi } from './share-notice'
import { downloadBlob } from './utils/download'
import {
  INSTRUMENT_FILE_ACCEPT,
  INSTRUMENT_FORMATS,
} from './utils/readInstrumentFile'
import { writeDmp } from './utils/writeDmp'

const importInstruments = () => {
  const fileInput = document.createElement('input')
  fileInput.type = 'file'
  fileInput.accept = INSTRUMENT_FILE_ACCEPT
  fileInput.multiple = true
  fileInput.addEventListener(
    'change',
    () => fileInput.files && importInstrumentFiles(fileInput.files),
  )
  fileInput.click()
}

const restoreBackup = () => {
  const fileInput = document.createElement('input')
  fileInput.type = 'file'
  fileInput.accept = '.json'

  fileInput.addEventListener('change', (event) => {
    const target = event.target as HTMLInputElement

    const file = target.files?.[0]

    if (file) {
      const reader = new FileReader()

      reader.onload = (e) => {
        // loadBackup reloads on success; a returned string is the failure reason
        const err = loadBackup(e.target?.result as string)
        if (err) {
          console.error('Load Backup:', err)
          alert(err)
        }
      }

      reader.readAsText(file)
    }
  })

  fileInput.click()
}

const downloadBackup = () =>
  downloadBlob(
    new Blob([JSON.stringify(state)], { type: 'application/json' }),
    `backup-${new Date().toISOString().slice(0, 10)}.json`,
  )

const exportInstruments = async () => {
  // create zip
  const zipWriter = new zip.ZipWriter(new BlobWriter('application/zip'))

  const indices = Object.values(state.library).map((i) => i.id)

  // zip.js chokes on duplicate names and '/'; one bad instrument name would
  // throw mid-export
  const used = new Set<string>()
  for (const index of indices) {
    const libEntry = state.library[index]
    const inst = libEntry.instrument
    const base = (libEntry.name || 'instrument').replaceAll('/', '-')
    let name = base
    for (let n = 2; used.has(name); n++) name = `${base} (${n})`
    used.add(name)
    const bytes = writeDmp(inst)

    // add file to zip
    await zipWriter.add(
      `${name}.dmp`,
      new Uint8ArrayReader(new Uint8Array(bytes)),
    )
  }

  // finalize zip
  const zipBlob = await zipWriter.close()

  downloadBlob(zipBlob, 'library.zip')
}

const LibraryBrowser = () => {
  const snap = useSnapshot(state)
  const ui = useSnapshot(shareUi)

  // a link-opened instrument lands in "Your instruments", below the fold: bring it into view
  // biome-ignore lint/correctness/useExhaustiveDependencies: ui.highlight is the trigger; the query reads its result in the DOM
  useEffect(() => {
    document
      .querySelector('#browser .instrument-entry.shared')
      ?.scrollIntoView({ block: 'nearest' })
  }, [ui.highlight])

  const entries = Object.values(snap.library)
  const factory = entries.filter((e) => e.system)
  const yours = entries.filter((e) => !e.system)

  const entry = (inst: (typeof entries)[number]) => (
    <nav
      className={`instrument-entry${inst.id === ui.highlight ? ' shared' : ''}`}
      key={inst.id}
    >
      {/* biome-ignore lint/a11y/useValidAnchor: link used as a button; its handler calls preventDefault */}
      <a
        href="#"
        title={inst.name}
        onClick={(ev) => {
          ev.preventDefault()
          assignFromLibrary(inst.id)
          state.browserOn = false
        }}
      >
        {inst.name}
      </a>
      <div className="toolbar">
        {!inst.system && (
          <button
            type="button"
            title="Rename"
            onClick={() => {
              const name = prompt(
                'Instrument name:',
                snap.library[inst.id].name,
              )
              if (!name) {
                return
              }
              state.library[inst.id].name = name
            }}
          >
            ✎
          </button>
        )}
        <PreviewButton id={inst.id} instrument={inst.instrument} />
        <button
          type="button"
          title="Copy share link"
          onClick={() =>
            copyShareLink(
              inst.name,
              snap.library[inst.id].instrument as Instrument,
            )
          }
        >
          🔗
        </button>
      </div>
    </nav>
  )

  const grid = (items: typeof entries) => {
    const cols = 4
    const perCol = Math.ceil(items.length / cols)
    return (
      <div className="four-cols">
        {Array.from({ length: cols }, (_, i) => (
          // biome-ignore lint/suspicious/noArrayIndexKey: positional slot: the index is its identity
          <div className="col" key={i}>
            {items.slice(i * perCol, (i + 1) * perCol).map(entry)}
          </div>
        ))}
      </div>
    )
  }

  return (
    <div className="instruments-list">
      {grid(factory)}
      {yours.length > 0 && (
        <>
          <h4 className="library-section">Your instruments</h4>
          {grid(yours)}
        </>
      )}
    </div>
  )
}

const PatchBrowser = () => {
  const snap = useSnapshot(state)

  return (
    <table className="instruments-matrix">
      <thead>
        <tr>
          <th></th>
          {snap.patches[snap.pid].scenes[0].channels.map((_ch, cid) => (
            // biome-ignore lint/suspicious/noArrayIndexKey: positional slot: the index is its identity
            <th key={cid}>
              <span>{cid + 1}</span>
            </th>
          ))}
        </tr>
      </thead>
      <tbody>
        {snap.patches[snap.pid].scenes.map((p, sid) => (
          // biome-ignore lint/suspicious/noArrayIndexKey: positional slot: the index is its identity
          <tr key={sid}>
            <td>{'ABCD'[sid]}</td>
            {p.channels.map((ch, cid) => {
              return (
                // biome-ignore lint/a11y/useKeyWithClickEvents: mouse-only control; keyboard access is its own change
                <td
                  // biome-ignore lint/suspicious/noArrayIndexKey: positional slot: the index is its identity
                  key={cid}
                  className={`cell`}
                  onClick={() => {
                    assignFromChannel(sid, cid)
                    state.browserOn = false
                  }}
                >
                  {channelName(ch, snap.library)}
                </td>
              )
            })}
          </tr>
        ))}
      </tbody>
    </table>
  )
}

const categories = [
  'ALL',
  'ARP',
  'BASS',
  'BELL',
  'BRASS',
  'DRONE',
  'DRUM',
  'KEYS',
  'LEAD',
  'METAL',
  'NOISE',
  'ORG',
  'PAD',
  'PLUCK',
  'SFX',
  'STR',
  'USER',
]

export const Browser = () => {
  const snap = useSnapshot(state)

  const closeAction = () => {
    state.browserOn = false
  }

  if (!snap.browserOn) return null

  return (
    <div className="modal">
      <div className="modal-content">
        <div id="browser">
          <ShareNotice inBrowser />
          <nav>
            {snap.browserType === 'library' ? (
              <>
                <span>Category:</span>
                <select
                  onChange={(ev) => {
                    state.browserCategory = ev.target.value
                  }}
                  value={snap.browserCategory}
                >
                  {categories.map((c) => (
                    <option key={c} value={c}>
                      {c}
                    </option>
                  ))}
                </select>
                <button
                  type="button"
                  title="Patch Browser"
                  onClick={() => {
                    state.browserType = 'patch'
                  }}
                >
                  Copy from Patch
                </button>
              </>
            ) : (
              <>
                <span>Copy from Patch</span>
                <button
                  type="button"
                  title="Library Browser"
                  onClick={() => {
                    state.browserType = 'library'
                  }}
                >
                  Pick from Library
                </button>
              </>
            )}

            <div className="toolbar">
              <button
                type="button"
                title="Save Backup"
                onClick={downloadBackup}
              >
                💾
              </button>
              <button type="button" title="Load Backup" onClick={restoreBackup}>
                📂
              </button>
              <button
                type="button"
                title={`Import instruments — ${INSTRUMENT_FORMATS.map((f) => `.${f.ext} (${f.app})`).join(', ')}`}
                onClick={importInstruments}
              >
                📥
              </button>
              <button
                type="button"
                title="Export library as .dmp files (DefleMask-compatible zip)"
                onClick={exportInstruments}
              >
                📦
              </button>
              <button type="button" title="Close" onClick={closeAction}>
                x
              </button>
            </div>
          </nav>
          <br />
          {snap.browserType === 'library' ? (
            <LibraryBrowser />
          ) : (
            <PatchBrowser />
          )}
        </div>
      </div>
    </div>
  )
}
