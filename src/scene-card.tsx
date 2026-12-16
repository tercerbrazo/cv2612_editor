import React from 'react'
import { useSnapshot } from 'valtio'
import { sceneLetter, state } from './context'
import { dismissPendingScene, pastePendingScene, shareUi } from './share-notice'
import { OwnerOnly } from './tab-notice'
import { sameInstrument } from './utils/sameInstrument'

const SCENE_IDS = [0, 1, 2, 3] as const

// A shared scene before it lands: its six voices by name, then the scene of the open patch it replaces.
const SceneCard = () => {
  const { pendingScene: shared } = useSnapshot(shareUi)
  const snap = useSnapshot(state)
  if (!shared) return null
  const { scene, sources } = shared
  const count = Object.keys(sources).length
  const plural = count === 1 ? 'instrument' : 'instruments'

  return (
    <div className="modal card">
      <div
        className="modal-content instrument-card patch-card scene-card"
        role="dialog"
        aria-label="Shared scene"
      >
        <header>
          <div>
            <div className="card-kicker">Shared scene</div>
            <h2>
              {count} {plural} · LFO {scene.lfo || 'off'}
            </h2>
          </div>
        </header>

        <table className="card-ops">
          <thead>
            <tr>
              {scene.channels.map((_, cid) => (
                // biome-ignore lint/suspicious/noArrayIndexKey: positional slot: the index is its identity
                <th key={cid}>{cid + 1}</th>
              ))}
            </tr>
          </thead>
          <tbody>
            <tr>
              {scene.channels.map((ch, cid) => {
                const src = sources[ch.origin]
                return (
                  // biome-ignore lint/suspicious/noArrayIndexKey: positional slot: the index is its identity
                  <td key={cid}>
                    {src.name}
                    {sameInstrument(ch, src.instrument) ? '' : ' (*)'}
                  </td>
                )
              })}
            </tr>
          </tbody>
        </table>

        <p className="card-note">
          It replaces the scene you pick in patch {snap.patches[snap.pid].name},
          LFO included; Undo or Ctrl+Z brings that scene back.{' '}
          {count === 1
            ? 'Its instrument joins your library, reused if you already have it with the same name and sound.'
            : 'Its instruments join your library; one you already have, same name and sound, is reused.'}
        </p>

        <footer>
          <OwnerOnly>
            <span className="card-paste">Paste into scene</span>
            {SCENE_IDS.map((sid) => (
              <button
                key={sid}
                type="button"
                className="card-add"
                aria-label={`Paste into scene ${sceneLetter(sid)}`}
                onClick={() => pastePendingScene(sid)}
              >
                {sceneLetter(sid)}
              </button>
            ))}
          </OwnerOnly>
          <button type="button" onClick={dismissPendingScene}>
            Not now
          </button>
        </footer>
      </div>
    </div>
  )
}

export default SceneCard
