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
| `/` | Patch editor: four patches × six voices, operators, envelopes, LFO, sequencer. Instrument library with ▶ preview on an emulated YM2612, import of `.dmp`, `.tfi`, `.vgi` and `.fui`, export, share links |
| `/system` | Firmware update over MIDI (SysEx bootloader) or ISP, calibration, and the instrument bank that the config-mode dial selects |
| `/manual` | The tutorial, with interactive FM labs |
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
yarn test              # lint, typecheck and unit suites, no browser needed
yarn test:browser      # production build in a real Chrome (CHROME=/path to override)
yarn build
```

Deploys build with Yarn PnP on Netlify, where an undeclared import fails even though it resolves
locally. `yarn check:netlify` builds `HEAD` the same way; run it before pushing.

## Files generated from the firmware

The bootloader protocol, the EEPROM layout, the default bank, the firmware version and the
images in `public/firmware/` come from [`cv2612_fw`](https://github.com/tercerbrazo/cv2612_fw):

```sh
python3 ../cv2612_fw/bootloader/export_editor.py .        # released images
python3 ../cv2612_fw/bootloader/export_editor.py . --dev  # plus a dev build of the checkout
```

Do not edit `src/utils/*.gen.ts` by hand; the export refuses to run when they drift.

## Emulator

`src/audio/opn2.wasm` is Nuked OPN2 (`vendor/nuked-opn2/`) compiled by `scripts/build-opn2.sh`.

## License

MIT, except Nuked OPN2 and the code ported from it, which are LGPL-2.1: see `NOTICE`.
