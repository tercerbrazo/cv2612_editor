import React from 'react'
import { downloadBackup, restoreBackup } from '../backup'
import Panel from './Panel'

// the editor's own data, all of it: every patch and the instrument library
export default function EditorDataPanel() {
  return (
    <Panel id="editor-data" title="Editor backup">
      <p className="info">
        One .json file with every patch, your instrument library and your
        instrument bank. Restoring one replaces everything in this editor.
      </p>
      <div className="actions">
        <button type="button" className="plain" onClick={downloadBackup}>
          Back up
        </button>
        <button type="button" className="secondary" onClick={restoreBackup}>
          Restore…
        </button>
      </div>
    </Panel>
  )
}
