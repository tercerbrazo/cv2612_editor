// Every unit suite as [name, command, ...args]: run-tests.mjs runs them, test-mutations.mjs picks from them.
const TS = '--experimental-transform-types'
const BIN = 'node_modules/.bin'
export const SUITES = [
  ['lint', `${BIN}/biome`, 'check', '--error-on-warnings', 'src', 'scripts'],
  ['typecheck', `${BIN}/tsc`, '--noEmit', '-p', '.'],
  ['import', 'node', TS, 'scripts/test-import.mjs'],
  ['frames', 'node', 'scripts/test-frames.mjs'],
  ['telemetry-fixture', 'node', TS, 'scripts/test-telemetry-fixture.mjs'],
  ['fw-literals', 'node', 'scripts/check-fw-literals.mjs'],
  ['checklist', 'node', 'scripts/test-checklist.mjs'],
  ['calibration', 'node', 'scripts/test-calibration.mjs'],
  ['cal-wizard', 'node', 'scripts/test-cal-wizard.mjs'],
  ['uncalibrated-capture', 'node', 'scripts/sim-uncalibrated-capture.mjs'],
  ['monitor-parser', 'node', 'scripts/test-monitor-parser.mjs'],
  ['ispflasher', 'node', 'scripts/test-ispflasher.mjs'],
  ['midiflasher', 'node', 'scripts/test-midiflasher.mjs'],
  ['loopback', 'node', 'scripts/test-loopback.mjs'],
  ['catalog', 'node', 'scripts/test-catalog.mjs'],
  ['downgrade', 'node', TS, 'scripts/test-downgrade.mjs'],
  ['changelog', 'node', 'scripts/test-changelog.mjs'],
  ['changelog-tool', 'node', 'scripts/test-changelog-tool.mjs'],
  ['share-link', 'node', TS, 'scripts/test-share-link.mjs'],
  ['recall-clip', 'node', TS, 'scripts/test-recall-clip.mjs'],
  ['module-pitch', 'node', TS, 'scripts/test-module-pitch.mjs'],
  ['algorithm-drawing', 'node', TS, 'scripts/test-algorithm-drawing.mjs'],
  ['voice-alloc', 'node', TS, 'scripts/test-voice-alloc.mjs'],
  ['settings-options', 'node', TS, 'scripts/test-settings-options.mjs'],
  ['param-display', 'node', TS, 'scripts/test-param-display.mjs'],
  ['copy-name', 'node', TS, 'scripts/test-copy-name.mjs'],
  ['follow', 'node', TS, 'scripts/test-follow.mjs'],
  ['patch-file', 'node', TS, 'scripts/test-patch-file.mjs'],
  ['file-fuzz', 'node', TS, 'scripts/test-file-fuzz.mjs'],
  ['metamorphic', 'node', TS, 'scripts/test-metamorphic.mjs'],
  ['one-x', 'node', 'scripts/test-one-x.mjs'],
  ['one-escape', 'node', 'scripts/test-one-escape.mjs'],
  ['midi-io-replay', 'node', TS, 'scripts/test-midi-io-replay.mjs'],
  ['midi-in', 'node', TS, 'scripts/test-midi-in.mjs'],
  ['midi-queue', 'node', TS, 'scripts/test-midi-queue.mjs'],
  ['pace', 'node', TS, 'scripts/test-pace.mjs'],
  ['isp-fuses', 'node', 'scripts/test-isp-fuses.mjs'],
  ['flash-scenarios', 'node', 'scripts/test-flash-scenarios.mjs'],
  ['system', 'node', 'scripts/test-system.mjs'],
  ['midi-out-select', 'node', TS, 'scripts/test-midi-out-select.mjs'],
  ['licenses', 'node', 'scripts/test-licenses.mjs'],
  ['names', 'node', TS, 'scripts/test-names.mjs'],
  ['manual-engine', 'node', 'scripts/gen-manual-engine.mjs', '--check'],
  ['opn2', 'node', TS, 'scripts/test-opn2.mjs'],
  ['ym2612', 'node', TS, 'scripts/test-ym2612.mjs'],
  ['persist', 'node', TS, 'scripts/test-persist.mjs'],
  ['bank', 'node', TS, 'scripts/test-bank.mjs'],
  ['bank-file', 'node', TS, 'scripts/test-bank-file.mjs'],
  ['bank-e2e', 'node', TS, 'scripts/test-bank-e2e.mjs'],
  ['instrument-oracle', 'node', TS, 'scripts/test-instrument-oracle.mjs'],
  ['io-roundtrip', 'node', TS, 'scripts/test-io-roundtrip.mjs'],
  ['tuning', 'node', TS, 'scripts/test-tuning.mjs'],
  ['chip-layout', 'node', TS, 'scripts/test-chip-layout.mjs'],
  ['crc-vectors', 'node', 'scripts/gen-crc-vectors.mjs'],
  ['sync-stream', 'node', TS, 'scripts/gen-sync-stream.mjs'],
  ['sync-messages', 'node', TS, 'scripts/test-sync-messages.mjs'],
  ['biome-json', 'node', 'scripts/test-biome-json.mjs'],
  ['fw-contract', 'node', TS, 'scripts/test-fw-contract.mjs'],
  ['fw-gate', 'node', TS, 'scripts/test-fw-gate.mjs'],
  ['app-update', 'node', 'scripts/test-app-update.mjs'],
  ['bug-report', 'node', 'scripts/test-bug-report.mjs'],
  ['midi-access', 'node', TS, 'scripts/test-midi-access.mjs'],
  ['storage', 'node', TS, 'scripts/test-storage.mjs'],
  ['categories', 'node', TS, 'scripts/test-categories.mjs'],
  ['tab-owner', 'node', TS, 'scripts/test-tab-owner.mjs'],
  ['history', 'node', TS, 'scripts/test-history.mjs'],
  ['tab-owner-cases', 'node', TS, 'scripts/test-tab-owner-cases.mjs'],
  ['rescue', 'node', TS, 'scripts/test-rescue.mjs'],
  ['local-date', 'node', TS, 'scripts/test-local-date.mjs'],
  ['name-rule', 'node', TS, 'scripts/test-name-rule.mjs'],
  ['user-name', 'node', 'scripts/test-user-name.mjs'],
  ['scene-presets', 'node', TS, 'scripts/test-scene-presets.mjs'],
  ['error-handling', 'node', 'scripts/test-error-handling.mjs'],
  ['manual-svg', 'node', 'scripts/test-manual-svg.mjs'],
  ['manual-assets', 'node', 'scripts/test-manual-assets.mjs'],
  ['manual-panel', 'node', 'scripts/test-manual-panel.mjs'],
  ['manual-facts', 'node', 'scripts/test-manual-facts.mjs'],
  ['manual-coverage', 'node', TS, 'scripts/test-manual-coverage.mjs'],
  ['manual-ui-refs', 'node', 'scripts/test-manual-ui-refs.mjs'],
  ['manual-questions', 'node', 'scripts/test-manual-questions.mjs'],
  ['docs-es', 'node', 'scripts/gen-docs-es.mjs', '--check'],
  ['manual-tr', 'node', 'scripts/test-manual-tr.mjs'],
  ['i18n', 'node', TS, 'scripts/test-i18n.mjs'],
  ['colours', 'node', 'scripts/test-colours.mjs'],
  ['internal-refs', 'node', 'scripts/test-internal-refs.mjs'],
  ['ui-guards', 'node', TS, 'scripts/test-ui-guards.mjs'],
  ['suite-wiring', 'node', 'scripts/test-suite-wiring.mjs'],
]

// headless Chrome against a production build: run-tests.mjs --browser, BROWSER_COVERAGE=DIR to measure
export const BROWSER_SUITES = [
  ['browser', 'node', TS, 'scripts/test-browser.mjs'],
  ['browser-flash', 'node', TS, 'scripts/test-browser-flash.mjs'],
  ['browser-undo-views', 'node', TS, 'scripts/test-browser-undo-views.mjs'],
  [
    'browser-library-focus',
    'node',
    TS,
    'scripts/test-browser-library-focus.mjs',
  ],
  [
    'browser-manual-anchors',
    'node',
    TS,
    'scripts/test-browser-manual-anchors.mjs',
  ],
  ['browser-taken-names', 'node', TS, 'scripts/test-browser-taken-names.mjs'],
  ['browser-manual-ui', 'node', TS, 'scripts/test-browser-manual-ui.mjs'],
  ['browser-brief-notice', 'node', TS, 'scripts/test-browser-brief-notice.mjs'],
  [
    'browser-release-notice',
    'node',
    TS,
    'scripts/test-browser-release-notice.mjs',
  ],
  ['browser-library-rows', 'node', TS, 'scripts/test-browser-library-rows.mjs'],
  ['browser-row-actions', 'node', TS, 'scripts/test-browser-row-actions.mjs'],
  ['browser-module-wire', 'node', TS, 'scripts/test-browser-module-wire.mjs'],
  ['browser-axis-mark', 'node', TS, 'scripts/test-browser-axis-mark.mjs'],
  ['browser-i18n', 'node', TS, 'scripts/test-browser-i18n.mjs'],
  ['browser-fw-gate', 'node', TS, 'scripts/test-browser-fw-gate.mjs'],
]

// a browser suite outside BROWSER_SUITES runs, if at all, outside the coverage run
export const unwiredBrowserSuites = (files) => {
  const listed = new Set(BROWSER_SUITES.map((s) => s.at(-1)))
  return files.filter(
    (f) => /^scripts\/test-browser.*\.mjs$/.test(f) && !listed.has(f),
  )
}
export const coverageFile = (script) =>
  `${script
    .split(/[\\/]/)
    .pop()
    .replace(/\.mjs$/, '')}.json`
// the browser suites that left no coverage in a BROWSER_COVERAGE dir holding `names`
export const missingCoverage = (names) =>
  BROWSER_SUITES.map((s) => coverageFile(s.at(-1))).filter(
    (f) => !names.includes(f),
  )
