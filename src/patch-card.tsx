import React from 'react'
import { useSnapshot } from 'valtio'
import { sceneLetter } from './context'
import { addPendingPatch, dismissPendingPatch, shareUi } from './share-notice'
import { OwnerOnly } from './tab-notice'
import { sameInstrument } from './utils/sameInstrument'

// A shared patch before it joins the patches: its grid by name, then decide.
const PatchCard = () => {
  const { pendingPatch: file } = useSnapshot(shareUi)
  if (!file) return null
  const { patch, sources } = file
  const count = Object.keys(sources).length
  const plural = count === 1 ? 'instrument' : 'instruments'

  return (
    <div className="modal card">
      <div
        className="modal-content instrument-card patch-card"
        role="dialog"
        aria-label={`Shared patch ${patch.name}`}
      >
        <header>
          <div>
            <div className="card-kicker">Shared patch</div>
            <h2>{patch.name}</h2>
          </div>
        </header>

        <table className="card-ops">
          <thead>
            <tr>
              <th></th>
              {patch.scenes[0].channels.map((_, cid) => (
                // biome-ignore lint/suspicious/noArrayIndexKey: positional slot: the index is its identity
                <th key={cid}>{cid + 1}</th>
              ))}
            </tr>
          </thead>
          <tbody>
            {patch.scenes.map((scene, sid) => (
              // biome-ignore lint/suspicious/noArrayIndexKey: positional slot: the index is its identity
              <tr key={sid}>
                <td className="op-digit">{sceneLetter(sid)}</td>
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
            ))}
          </tbody>
        </table>

        <p className="card-note">
          Its {count} {plural} join your library; one you already have, same
          name and sound, is reused. Nothing of yours is overwritten.
        </p>

        <footer>
          <OwnerOnly>
            <button
              type="button"
              className="card-add"
              onClick={addPendingPatch}
            >
              Add patch {patch.name} with its {count} {plural}
            </button>
          </OwnerOnly>
          <button type="button" onClick={dismissPendingPatch}>
            Not now
          </button>
        </footer>
      </div>
    </div>
  )
}

export default PatchCard
