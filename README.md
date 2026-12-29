# CV2612 — editor

Web editor, firmware updater and tutorial for the CV2612 Eurorack module: a YM2612 FM voice
with MIDI in, V/OCT + gate and three CV inputs. Live at <https://cv2612.netlify.app>.
Firmware: [tercerbrazo/cv2612_fw](https://github.com/tercerbrazo/cv2612_fw), which also holds the schematic and BOM.

![The patch editor](.github/readme/editor.png)

It runs in the browser and talks to the module over Web MIDI; nothing to install. Use Chrome or
Edge: firmware updates need MIDI SysEx access, and the ISP flasher needs Web Serial.

## Pages

| Path | |
|---|---|
| `/` | Patch editor: module settings and X/Y/Z bindings, four patches × six voices, operators, envelopes, LFO, sequencer. Instrument library with ▶ preview on an emulated YM2612, MIDI In to play the edited instrument from a keyboard, import of `.dmp`, `.tfi`, `.vgi` and `.fui`, export, share links |
| `/system` | Firmware update over MIDI (SysEx bootloader) or ISP, calibration, and the instrument bank that the config-mode dial selects |
| `/docs` | The tutorial, with interactive FM labs |
| `#admin` | Monitor: live telemetry and the calibration wizard, for bench work |

The editor keeps its state in the browser (`localStorage`); share links carry one instrument.

## Develop

Node 22 (`mise.toml`) and Yarn 4 through Corepack (`packageManager` in `package.json`).

```sh
corepack enable
export YARN_NODE_LINKER=node-modules  # every yarn command; the scripts run vite from node_modules
yarn install
yarn dev               # http://localhost:2612
yarn lint              # Biome: formatting and import order
yarn test              # lint, typecheck and every unit suite, no browser needed
yarn test frames       # only the suites whose name contains "frames"; --bail stops at the first failure
yarn test:browser      # production build in a real Chrome (CHROME=/path to override)
yarn build
```

Deploys build with Yarn PnP on Netlify, where an undeclared import fails even though it resolves
locally. `yarn check:netlify` builds `HEAD` the same way; run it before pushing.

## Architecture

- **Editor state** lives in one valtio proxy, `state` in `src/context.tsx`, saved to
  `localStorage` on every change through `src/utils/storage.ts` (the only module that touches
  storage, and the owner of every key). Components read it with `useSnapshot`.
- **Sync to the module**: an edit sends its CC at once (`src/utils/paramsHelpers.ts` maps a
  parameter to channel and CC); a full sync is `buildSyncMessages` in `src/utils/syncMessages.ts`,
  closed by a CRC32 the module checks (`src/utils/checksum.ts`). Everything goes out through
  `src/midi-io.ts`, which owns the MIDI output, paces the stream and publishes output changes.
- **Firmware updates** (`src/flasher/`, the `/system` page): over MIDI, the firmware image is
  framed as SysEx for the module's bootloader (`src/utils/midiFlasher.ts`, protocol constants in
  `bootProtocol.gen.ts`); over ISP, an Arduino running ArduinoISP is driven by stk500 over Web
  Serial (`src/utils/ispFlasher.ts`), which also sets fuses and keeps the EEPROM. Both carry the
  user's instrument bank (`src/flasher/bank.ts`). `src/utils/serialBridge.ts` decides whether the
  flasher or the monitor holds the Arduino.
- **Monitor** (`#admin`, `src/monitor/`): reads the debug build's telemetry through the same
  Arduino; `frames.ts` splits binary frames from text lines, `useTelemetry.ts` owns the port, and
  the calibration wizard and checklist are pure functions over the samples.
- **MIDI In** (`src/midi-in.tsx`, `src/audio/live.ts`): notes from a chosen input play the
  instrument being edited on the tutorial's chip worklet, six voices with ownership so a held note
  is never stolen by a quick tap. Nothing is sent to the module.
- **Emulator**: `src/audio/opn2.wasm` (Nuked OPN2) renders the instrument ▶ preview through
  `src/audio/opn2Core.ts`; `src/audio/ym2612.js` holds the envelope model, resampler and loudness
  meter that the editor and the tutorial share.
- **Tutorial** (`/docs`; the old `/manual` still opens it): plain JS and CSS under `public/manual-doc/`, loaded by
  `public/manual-doc.html` without Vite. It gets copies of the chip engine from
  `scripts/gen-manual-engine.mjs`; its `#fw-data` block (modes, chords, scales, LED timings) and
  `#theme-tokens` styles are written by the firmware repo's `gen_manual_data.py --inject`.

## Tests

`yarn test` runs `scripts/run-tests.mjs`: Biome, `tsc`, then every suite below, one line each,
the output of any that fails and a summary. Each also runs alone, for example
`node --experimental-transform-types scripts/test-persist.mjs` (the runner shows each command).

| Suite | Checks |
|---|---|
| `test-import` | `.dmp`, `.tfi`, `.vgi`, `.fui` importers and the `.dmp` writer |
| `test-share-link` | every factory instrument survives a share link; malformed links are refused |
| `test-persist` | saved-state migrations, the factory refresh, no silent wipe |
| `test-storage` | the empty MIDI output is never saved; storage keys live only in `storage.ts` |
| `test-bank`, `test-catalog` | the user bank inside a firmware image; the shipped firmware catalog |
| `test-midiflasher`, `test-ispflasher`, `test-isp-fuses` | SysEx framing and pacing; stk500 bytes; fuses, lock and EEPROM against a fake ArduinoISP |
| `test-loopback`, `test-midi-access` | the interface loopback test; why the output list is empty |
| `test-system` | invariants of the `/system` page |
| `test-param-display`, `test-settings-options` | MUL as a ratio, detune signed; the receive-channel menu skips the settings and command channels |
| `test-copy-name`, `test-one-x`, `test-midi-io-replay` | save-as names; every × is the one XButton; late subscribers still learn the MIDI ports |
| `test-frames`, `test-monitor-parser`, `test-checklist`, `test-calibration`, `test-cal-wizard`, `sim-uncalibrated-capture` | monitor telemetry decoding and the calibration logic |
| `test-opn2`, `test-ym2612` | the wasm is Nuked OPN2 and in tune; the shared engine, resampler and meter |
| `gen-crc-vectors`, `gen-sync-stream` | the sync checksum and byte stream against the vectors shared with the firmware |
| `gen-manual-engine --check` | the tutorial's engine copies match `src/` |
| `test-manual-svg`, `test-manual-assets`, `test-colours`, `test-names` | tutorial markup, one colour source, one vocabulary |
| `test-app-update`, `test-error-handling`, `test-licenses`, `test-internal-refs` | deferred reload on deploy; ignored errors say why; licences; no internal codes |
| `test-browser` (`yarn test:browser`) | the production build in headless Chrome |

### Gating a pull request locally

`yarn ci --pr <number>` runs every job and step of `.github/workflows/ci.yml` on this machine, on
the pull request merged into its base, and writes one log per step and a summary to a new
directory (`--out` to choose it). `--comment` posts the summary on the pull request; without
`--pr` it checks `HEAD` merged into `origin/main`. `run:` steps run as written; each `uses:`
action maps to a local equivalent in `scripts/local_ci.py`, and anything it cannot map is an
error. Paths that differ per machine (clones of other repositories, cache directories, extra
environment, a gate lock and the merge queue that orders waiting for it) go in the JSON file
named by `$CV2612_LOCAL_CI_CONFIG`, default `~/.config/cv2612/local-ci.json`; the script's
`--help` shows the format. Each job gets free ports for the browser scripts.

Every checkout is its own `git clone --shared` of the local clone: objects are borrowed read-only,
while refs, config and `.git/shallow` stay in the job, so a step's `git fetch --depth 1` cannot make
the local clone shallow. A shallow source clone is refused. Every `run:` step runs under
`systemd-run --user --scope` with `MemoryMax` from `memory_max` in the config (default `6G`) and no
swap; without a working `systemd-run` the script refuses to start unless given `--no-memory-cap`.
The cap is printed in the summary.

## Versions and changelog

The editor, the firmware and the manual share one version, `vX.Y`, from the firmware's
`src/version.h` (`src/utils/version.gen.ts`, shown in the header; `package.json` must read `X.Y.0`).
A pull request that changes `src/` or `public/manual-doc.html` adds its line under «Unreleased»
in `public/changelog-doc.html` (Module, Editor or Manual) and its Spanish in
`i18n/changelog-doc.es.json`, or carries the `no-changelog` label; CI checks it with
`scripts/changelog.mjs`, which the firmware's `tools/release.py` also uses to turn «Unreleased»
into the release's section.

## Files generated from the firmware

The bootloader protocol, the EEPROM layout, the play modes, the default bank, the firmware
version and the images in `public/firmware/` come from [`cv2612_fw`](https://github.com/tercerbrazo/cv2612_fw):

```sh
python3 ../cv2612_fw/bootloader/export_editor.py .        # released images
python3 ../cv2612_fw/bootloader/export_editor.py . --dev  # plus a dev build of the checkout
```

Do not edit `src/utils/*.gen.ts` by hand; the export refuses to run when they drift.

## Firmware-gated controls

The editor sends a module only what its firmware understands. The target firmware is, in order:
the version the Monitor reads from telemetry, the last one flashed, read over ICSP or picked
under System → Module firmware in this browser, else the latest stable release. A control the
target lacks is disabled, its tooltip names the firmware that has it, and its CCs are not sent;
the patch keeps its value. The CRC hashes a missing setting at its firmware default.

Every setting, patch parameter and command carries the first release that knows it, in
`src/utils/fwFeatures.ts` (`PARAM_SINCE`, `COMMAND_SINCE`, `PERFORMANCE_SINCE`). The tables are
typed as total over the firmware's own enums, so a new one does not compile until it is tagged:

- a feature in firmware main but in no release yet: `'next'` (off for every target; `#admin`
  can pick `main` for the bench);
- once the release is cut: its `'vX.Y'`, then `node scripts/gen-fw-history.mjs ../cv2612_fw`
  to refresh `scripts/fixtures/fw-protocol-history.json` — `test-fw-gate.mjs` checks each tag
  against the first release whose sources have it.

`Slider` and `Dropdown` gate themselves from their parameter id. A control built otherwise
calls `useParamGate(id)` and disables itself when it returns a reason. A CC in no table throws
instead of going out. A new patch parameter some release lacks also needs its neutral value in
the CRC projection (`settingsAsKnownBy` covers settings only); the test says so.

## Emulator

`src/audio/opn2.wasm` is Nuked OPN2 (`vendor/nuked-opn2/`) compiled by `scripts/build-opn2.sh`.

## License

MIT, except Nuked OPN2 and the code ported from it, which are LGPL-2.1: see `NOTICE`.
