// Each mutation must make one of its named suites fail; one that does not apply or load is an ERROR.
// node scripts/test-mutations.mjs [name ...]
import { spawnSync } from 'node:child_process'
import {
  cpSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { BROWSER_SUITES, SUITES } from './suites.mjs'

const ROOT = new URL('../', import.meta.url).pathname
// [name, file, text, replacement, suites that must catch it]
const MUTATIONS = [
  [
    'axis mark: the last bound axis wins',
    'src/utils/drivingAxis.ts',
    'const driving = DRIVING_AXIS[pm]?.[mask]',
    'const driving = 31 - Math.clz32(mask)',
    ['browser-axis-mark'],
  ],
  [
    'axis mark: a muted axis not marked blocked',
    'src/utils/drivingAxis.ts',
    'blocked: driving !== undefined',
    'blocked: false',
    ['browser-axis-mark'],
  ],
  [
    'calibration wizard leaves its settings on the module',
    'src/monitor/CalibrationMode.tsx',
    'if (changedRef.current) restoreCleanState()',
    '',
    ['browser-module-wire'],
  ],
  [
    'calibration wizard: a play mode it sends goes unrecorded',
    'src/monitor/CalibrationMode.tsx',
    "      changedRef.current = true\n      MidiIO.sendCC(...settingCC('PLAY_MODE', mode))",
    "      MidiIO.sendCC(...settingCC('PLAY_MODE', mode))",
    ['browser-module-wire'],
  ],
  [
    'calibration wizard stays open when the Monitor is left',
    'src/monitor/Monitor.tsx',
    'if (!visible) setCalMode(false)',
    'if (!visible) return',
    ['browser-module-wire'],
  ],
  [
    'history depth not capped',
    'src/utils/history.ts',
    'if (this.past.length > this.depth) this.past.shift()',
    'if (this.past.length > this.depth * 2) this.past.shift()',
    ['history'],
  ],
  [
    'history redo kept after a new edit',
    'src/utils/history.ts',
    '    this.future = []\n    const top',
    '    const top',
    ['history'],
  ],
  [
    'history drag split into a step per move',
    'src/utils/history.ts',
    'top.gesture === gesture',
    'top.gesture !== gesture',
    ['history'],
  ],
  [
    'history step left open after an undo',
    'src/utils/history.ts',
    '    this.open = false\n    const step = this.past.pop()',
    '    const step = this.past.pop()',
    ['history'],
  ],
  [
    'baseline written as a plain JSON dump',
    'scripts/biome-json.mjs',
    '  return r.stdout\n',
    "  return JSON.stringify(value, null, 1) + '\\n'\n",
    ['biome-json'],
  ],
  [
    'downgrade: the same layout warns',
    'src/flasher/downgrade.ts',
    'if (keeps(imageMagic, module.magic))',
    'if (false)',
    ['downgrade'],
  ],
  [
    'downgrade: an older image over a newer module passes',
    'src/flasher/downgrade.ts',
    "? { kind: 'older', seenAs: module.seenAs }",
    "? { kind: 'none' }",
    ['downgrade'],
  ],
  [
    'downgrade: unknown module never warns',
    'src/flasher/downgrade.ts',
    'if (imageMagic >= newest)',
    'if (imageMagic >= 0)',
    ['downgrade'],
  ],
  [
    'reset warning: an image that does not say its layout passes',
    'src/flasher/downgrade.ts',
    "if (imageMagic === null) return { kind: 'unknown-image' }",
    "if (imageMagic === null) return { kind: 'none' }",
    ['downgrade'],
  ],
  [
    'reset warning: any newer image is taken to migrate the module',
    'src/flasher/downgrade.ts',
    '(imageMagic === EEPROM_MAGIC && moduleMagic === PREV_EEPROM_MAGIC)',
    'moduleMagic < imageMagic',
    ['downgrade'],
  ],
  [
    'reset warning: a module on an older layout it does not migrate passes',
    'src/flasher/downgrade.ts',
    ": { kind: 'unmigrated', seenAs: module.seenAs }",
    ": { kind: 'none' }",
    ['downgrade'],
  ],
  [
    'reset warning: only catalog releases are judged',
    'src/flasher/FirmwareFlasher.tsx',
    "picked && !(route === 'icsp' && eeprom === 'reset')",
    "entry && !(route === 'icsp' && eeprom === 'reset')",
    ['browser'],
  ],
  [
    'reset warning: the send step skips the tick',
    'src/flasher/FirmwareFlasher.tsx',
    'if (resetPending) throw new Error(RESET_UNTICKED)',
    '',
    ['browser'],
  ],
  [
    'downgrade: a blank EEPROM read over ICSP counts as a layout',
    'src/flasher/downgrade.ts',
    'if (icsp && catalog.some((f) => f.eepromMagic === icsp.magic))',
    'if (icsp)',
    ['downgrade'],
  ],
  [
    'downgrade: the last flash outranks telemetry',
    'src/flasher/downgrade.ts',
    'const live = catalog.find((f) => f.version === telemetry)',
    'const live = catalog.find((f) => f.label === lastFlash)',
    ['downgrade'],
  ],
  [
    'downgrade: since names the newest version on the layout',
    'src/flasher/downgrade.ts',
    'versionKey(a.version) - versionKey(b.version)',
    'versionKey(b.version) - versionKey(a.version)',
    ['downgrade'],
  ],
  [
    'catalog accepts an entry without eepromMagic',
    'src/flasher/firmwareCatalog.ts',
    '!Number.isInteger(f.eepromMagic) ||',
    '',
    ['downgrade'],
  ],
  [
    'share link CRC-8 polynomial',
    'src/utils/shareLink.ts',
    '((c << 1) ^ 0x07)',
    '((c << 1) ^ 0x09)',
    ['share-link'],
  ],
  [
    'share link bits LSB first',
    'src/utils/shareLink.ts',
    'out[bit >> 3] |= 0x80 >> (bit & 7)',
    'out[bit >> 3] |= 1 << (bit & 7)',
    ['share-link'],
  ],
  [
    'share link padding bits ignored',
    'src/utils/shareLink.ts',
    'V2_BITS) !== 0)',
    'V2_BITS) < 0)',
    ['share-link'],
  ],
  [
    'names not cut to NAME_MAX',
    'src/utils/names.ts',
    '[...clean(raw)].slice(0, NAME_MAX)',
    '[...clean(raw)].slice(0, NAME_MAX * 2)',
    ['names', 'name-rule', 'share-link'],
  ],
  [
    'share link unknown fields accepted',
    'src/utils/shareLink.ts',
    'if (extra.length) throw',
    'if (extra.length < 0) throw',
    ['share-link'],
  ],
  [
    'share link keeps base64 padding',
    'src/utils/shareLink.ts',
    ".replace(/=+$/, '')",
    '',
    ['share-link'],
  ],
  [
    'channel_t LR one bit low',
    'src/utils/channelBytes.ts',
    '((lr & 3) << 6)',
    '((lr & 3) << 5)',
    ['bank', 'crc-vectors', 'sync-messages'],
  ],
  [
    'channel_t detune loses its sign bit',
    'src/utils/channelBytes.ts',
    '((op.det & 7) << 4)',
    '((op.det & 3) << 4)',
    ['bank', 'crc-vectors', 'sync-messages'],
  ],
  [
    'DMP written as version 10',
    'src/utils/writeDmp.ts',
    'bytes.push(0x09)',
    'bytes.push(0x0a)',
    ['import', 'patch-file', 'file-fuzz'],
  ],
  [
    'DMP rate scaling and detune swapped',
    'src/utils/writeDmp.ts',
    '    bytes.push(op.rs)\n    bytes.push(op.det)',
    '    bytes.push(op.det)\n    bytes.push(op.rs)',
    ['import', 'patch-file', 'file-fuzz'],
  ],
  [
    'DMP detune read as 3 bits',
    'src/utils/readDmp.ts',
    'data[o + 8] & 0x0f)',
    'data[o + 8] & 0x07)',
    ['import', 'file-fuzz'],
  ],
  [
    'DMP 2-operator file accepted',
    'src/utils/readDmp.ts',
    'data[2] === 0)',
    'data[2] === 99)',
    ['import', 'file-fuzz'],
  ],
  [
    'bank count not written',
    'src/flasher/bank.ts',
    'mem[data - BANK_HEADER_LEN + 4] = bank.length',
    'mem[data - BANK_HEADER_LEN + 4] = capacity',
    ['bank'],
  ],
  [
    'bank stale room kept',
    'src/flasher/bank.ts',
    'mem.fill(0, data, data + capacity * CHANNEL_T_LEN)',
    'mem.fill(0, data, data)',
    ['bank'],
  ],
  [
    'bank header found twice accepted',
    'src/flasher/bank.ts',
    'if (hits.length > 1)',
    'if (hits.length > 99)',
    ['bank'],
  ],
  [
    'bank count past capacity accepted',
    'src/flasher/bank.ts',
    'if (count > capacity)',
    'if (count > 255)',
    ['bank'],
  ],
  [
    'sync CRC-32 polynomial',
    'src/utils/checksum.ts',
    'crc = (crc << 1) ^ CRC32_POLY',
    'crc = (crc << 1) ^ (CRC32_POLY ^ 2)',
    ['crc-vectors', 'sync-messages'],
  ],
  [
    'sync CRC nibbles high first',
    'src/utils/syncMessages.ts',
    '((crc32 >> (index * CRC32_CHUNK_BITS)) & nibble)',
    '((crc32 >> ((CRC32_CHUNKS - 1 - index) * CRC32_CHUNK_BITS)) & nibble)',
    ['sync-messages', 'follow'],
  ],
  [
    'SYNC leaves old sequence steps',
    'src/utils/syncMessages.ts',
    '  out.push(cmd(MidiCommands.CLEAR_SEQ))\n',
    '',
    ['sync-messages'],
  ],
  [
    'patch file of another version read',
    'src/utils/patchFile.ts',
    'if (v.version !== CURRENT_VERSION)',
    'if (v.version === -1)',
    ['patch-file'],
  ],
  [
    'patch file drops its sources',
    'src/utils/patchFile.ts',
    '.filter((id) => id in library)',
    '.filter(() => false)',
    ['patch-file'],
  ],
  [
    'editor TL one bit short',
    'src/utils/paramsHelpers.ts',
    'const paramBitness = PARAM_BITS\n',
    'const paramBitness = { ...PARAM_BITS, tl: 6 }\n',
    ['fw-contract'],
  ],
  [
    'editor CC order rs/am swapped',
    'src/utils/paramsHelpers.ts',
    'const PARAM_INDEXES = PARAM_NAMES\n',
    "const PARAM_INDEXES = PARAM_NAMES.map((n) => (n === 'rs' ? 'am' : n === 'am' ? 'rs' : n))\n",
    ['fw-contract'],
  ],
  [
    'editor quantize one past the firmware',
    'src/utils/paramsHelpers.ts',
    '  qz: QUANTIZE_MAX,',
    '  qz: QUANTIZE_MAX + 1,',
    ['fw-contract'],
  ],
  [
    'editor bend range past 127',
    'src/utils/paramsHelpers.ts',
    '  pbu: 24,',
    '  pbu: 200,',
    ['fw-contract'],
  ],
  [
    'scene C sent on scene A channels',
    'src/utils/paramsHelpers.ts',
    'const ch = cid + (sid < 2 ? 0 : CHANNELS_COUNT)',
    'const ch = cid + (sid < 3 ? 0 : CHANNELS_COUNT)',
    ['fw-contract'],
  ],
  [
    'CRC32 polynomial retyped',
    'src/utils/checksum.ts',
    'crc = (crc << 1) ^ CRC32_POLY',
    'crc = (crc << 1) ^ 0x04c11db7',
    ['fw-literals'],
  ],
  [
    'bootloader CRC-16 polynomial retyped',
    'src/utils/midiFlasher.ts',
    '((crc << 1) ^ BOOT_CRC16_POLY)',
    '((crc << 1) ^ 0x1021)',
    ['fw-literals'],
  ],
  [
    'commands channel retyped in a stimulus',
    'src/monitor/stimuli.ts',
    'MidiIO.sendCC(COMMANDS_CHANNEL, MidiCommands.TOGGLE_DEBUG, on ? 1 : 0)',
    'MidiIO.sendCC(15, MidiCommands.TOGGLE_DEBUG, on ? 1 : 0)',
    ['fw-literals'],
  ],
  [
    'quantize off retyped',
    'src/utils/settingsCC.ts',
    "settingCC('QUANTIZE', QUANTIZE_OFF)",
    "settingCC('QUANTIZE', 0)",
    ['fw-literals'],
  ],
  [
    'a generated constant declared again',
    'src/utils/persist.ts',
    'export const SCENE_COUNT = PATCHES_COUNT\n',
    'export const SCENE_COUNT = PATCHES_COUNT\nconst OP_PARAM_COUNT = 10\n',
    ['fw-literals'],
  ],
  [
    'voice count retyped',
    'src/context.tsx',
    'Array.from({ length: MAX_VOICES })',
    'Array.from({ length: 6 })',
    ['fw-literals'],
  ],
  [
    'chart LFO row typed by hand',
    'scripts/gen-midi-chart.mjs',
    "effect: 'LFO rate, live",
    "msg: 'CC5', effect: 'LFO rate, live",
    ['fw-literals'],
  ],
  [
    'chart mod wheel CC typed by hand',
    'scripts/gen-midi-chart.mjs',
    'cc: MOD_W_CC,',
    'cc: 1,',
    ['fw-literals'],
  ],
  [
    'all notes off retyped in a raw message',
    'src/diagnostics/tuning.ts',
    '[0xb0 | ch, ALL_NOTES_OFF_CC, 0]',
    '[0xb0 | ch, 123, 0]',
    ['fw-literals'],
  ],
  [
    'telemetry toggle CC typed into a tooltip',
    'src/monitor/Monitor.tsx',
    "'no MIDI output; pick one in the Editor tab'",
    "'no MIDI output; pick one in the Editor tab (CC114)'",
    ['fw-literals'],
  ],
  [
    'an allowlist entry left behind',
    'src/monitor/charts.ts',
    'max: 1023,',
    'max: 1022,',
    ['fw-literals'],
  ],
  [
    'telemetry jack bits crossed',
    'src/monitor/frames.ts',
    's.yConn = (v & JACK_Y) !== 0',
    's.yConn = (v & JACK_Z) !== 0',
    ['telemetry-fixture'],
  ],
  [
    'telemetry loop rate one byte wide',
    'src/monitor/frames.ts',
    "F('loopRate', 2),",
    "F('loopRate', 1),",
    ['telemetry-fixture'],
  ],
  [
    'Monitor log: the restored scene one slot off',
    'src/monitor/frames.ts',
    'SLOT_NAMES[value % SLOT_NAMES.length]',
    'SLOT_NAMES[(value + 1) % SLOT_NAMES.length]',
    ['telemetry-fixture'],
  ],
  [
    'Monitor log: an instrument load names the first scene, not its own',
    'src/monitor/frames.ts',
    'SLOT_NAMES[slot]',
    'SLOT_NAMES[0]',
    ['telemetry-fixture'],
  ],
  [
    'Monitor log: a mode change shows the raw mode number',
    'src/monitor/frames.ts',
    'modeName(value)',
    'value',
    ['telemetry-fixture'],
  ],
  [
    "golden CRC not the firmware's",
    'scripts/fixtures/golden-crc.json',
    '"default": 1291195411',
    '"default": 1291195412',
    ['crc-vectors'],
  ],
  [
    "the manual's evenZone rounds its own way",
    'public/manual-doc/fw.js',
    '((Math.round(v) + 128) * n) >> 8',
    '((Math.round(v) + 127) * n) >> 8',
    ['manual-facts'],
  ],
  [
    'MIDI In ignores the sustain pedal',
    'src/midi-io.ts',
    '  else if (kind === 0xb0 && note === PEDAL_CC)',
    '  else if (false)',
    ['midi-in'],
  ],
  [
    'MIDI In pedal threshold off by one',
    'src/midi-io.ts',
    'down: vel >= PEDAL_DOWN_MIN',
    'down: vel > PEDAL_DOWN_MIN',
    ['midi-in'],
  ],
  [
    'POLY takes the lowest free voice',
    'src/audio/voiceAlloc.js',
    '      last = (last + 1) % n\n',
    '      last = k\n',
    ['voice-alloc'],
  ],
  [
    'POLY steals a held voice before a sustained one',
    'src/audio/voiceAlloc.js',
    '(s === SUSTAINED && w === HELD) ||\n        ',
    '',
    ['voice-alloc'],
  ],
  [
    'POLY strikes a key already down again',
    'src/audio/voiceAlloc.js',
    '? strike(i, note) : -1',
    '? strike(i, note) : strike(i, note)',
    ['voice-alloc'],
  ],
  [
    "the voice lab's POLY takes the lowest unkeyed voice",
    'public/manual-doc/voice-engine.js',
    '        const i = poly.noteOn(n)\n',
    '        const i = poly.noteOn(n) < 0 ? -1 : Math.max(0, v.findIndex((x) => !x.keyed))\n',
    ['voice-alloc'],
  ],
  [
    'the voice lab keeps a re-pressed key where it was in the stack',
    'public/manual-doc/voice-engine.js',
    '        stack = stack.filter((x) => x !== n)\n        if (stack.length < 16)',
    '        if (!stack.includes(n) && stack.length < 16)',
    ['voice-alloc'],
  ],
  [
    "the voice lab's note stack holds a 17th key",
    'public/manual-doc/voice-engine.js',
    'if (stack.length < 16) stack.push(n)',
    'if (stack.length < 17) stack.push(n)',
    ['voice-alloc'],
  ],
  [
    "the voice lab's allocator copy drifts from src/",
    'public/manual-doc/voice-alloc.js',
    '      last = (last + 1) % n\n',
    '      last = k\n',
    ['manual-engine', 'voice-alloc'],
  ],
  [
    'shipped bootloader.hex stamped with another BOOT_VERSION',
    'src/utils/bootProtocol.gen.ts',
    'export const BOOT_VERSION = 0x3',
    'export const BOOT_VERSION = 0x2',
    ['catalog'],
  ],
  [
    'shortcut acts on a hidden view',
    'src/view-keys.ts',
    '  if (shown !== view) return false\n',
    '',
    ['ui-guards', 'browser-undo-views'],
  ],
  [
    'App never says which view is shown',
    'src/App.tsx',
    '  viewUi.shown = activeView\n',
    '',
    ['browser-undo-views'],
  ],
  [
    'settings controls count as the patch view',
    'src/App.tsx',
    '<section className="panel module" {...keyScope(\'settings\')}>',
    '<section className="panel module">',
    ['browser-undo-views'],
  ],
  [
    'a page-wide keydown outside listenForView',
    'src/patch.tsx',
    "    return listenForView('editor', {",
    "    document.addEventListener('keydown', onKey)\n    return listenForView('editor', {",
    ['ui-guards'],
  ],
  [
    'Tab wraps out of a dialog',
    'src/utils/focusStops.ts',
    '% n\n',
    '% (n + 1)\n',
    ['ui-guards', 'browser-library-focus'],
  ],
  [
    'dialog Tab left to the browser',
    'src/modal.tsx',
    "if (e.key !== 'Tab' ||",
    "if (e.key !== 'Tabs' ||",
    ['browser-library-focus'],
  ],
  [
    'dialog leaves the page operable',
    'src/modal.tsx',
    "        sib.setAttribute(INERT, '')\n",
    '',
    ['browser-library-focus'],
  ],
  [
    'dialog not aria-modal',
    'src/modal.tsx',
    'aria-modal="true"',
    'aria-modal="false"',
    ['ui-guards', 'browser-library-focus'],
  ],
  [
    'focus not returned to the opener',
    'src/modal.tsx',
    '        back.focus()\n',
    '        void back\n',
    ['browser-library-focus'],
  ],
  [
    'a dialog role outside the primitive',
    'src/patch-library.tsx',
    '<div id="patch-library" className="library">',
    '<div id="patch-library" className="library" role="dialog">',
    ['ui-guards'],
  ],
  [
    'smooth scroll back in the manual',
    'public/manual-doc/manual.css',
    '* { box-sizing: border-box; }\n',
    '* { box-sizing: border-box; }\nhtml { scroll-behavior: smooth; }\n',
    ['ui-guards', 'browser-manual-anchors'],
  ],
  [
    'manual section link lands once',
    'public/manual-doc/draw.js',
    'relander.observe(document.documentElement)',
    'void relander',
    ['browser-manual-anchors'],
  ],
  [
    'rename counts its own name as taken',
    'src/utils/names.ts',
    '(id === self ? [] : [e.name])',
    '[e.name]',
    ['ui-guards', 'browser-taken-names'],
  ],
  [
    'new library entry keeps a taken name',
    'src/context.tsx',
    'const name = nameAmong(state.library, raw)',
    'const name = nameAmong({}, raw)',
    ['browser-taken-names'],
  ],
  [
    'instrument rename keeps a taken name',
    'src/context.tsx',
    'entry.name = nameAmong(state.library, name, id)',
    'entry.name = nameAmong({}, name)',
    ['browser-taken-names'],
  ],
  [
    'new patch keeps a taken name',
    'src/context.tsx',
    'name: nameAmong(state.patches, patch.name)',
    'name: nameAmong({}, patch.name)',
    ['browser-taken-names'],
  ],
  [
    'patch rename keeps a taken name',
    'src/context.tsx',
    'state.patches[pid].name = nameAmong(state.patches, raw, pid)',
    'state.patches[pid].name = nameAmong({}, raw)',
    ['browser-taken-names'],
  ],
  [
    'a patch renamed around nameAmong',
    'src/patch-library.tsx',
    'if (name) renamePatch(pid, name)',
    'if (name) state.patches[pid].name = name',
    ['ui-guards'],
  ],
  [
    'Undid notice never leaves',
    'src/share-notice.tsx',
    "if (shareUi.brief && briefs === mine) say('')",
    "if (shareUi.brief && briefs === -mine) say('')",
    ['browser-brief-notice'],
  ],
  [
    'Undid notice carried into the instrument library',
    'src/share-notice.tsx',
    "subscribeKey(state, 'browserOn', dropBrief, true)\n",
    '',
    ['browser-brief-notice'],
  ],
  [
    'Undid notice carried into the patch library',
    'src/share-notice.tsx',
    "subscribeKey(libraryUi, 'patchOn', dropBrief, true)\n",
    '',
    ['browser-brief-notice'],
  ],
  [
    "library row actions reserve the name's width",
    'src/styles.sass',
    '      position: absolute\n      right: 100%',
    '      position: static\n      right: 100%',
    ['browser-library-rows'],
  ],
  [
    'library row actions shown at rest',
    'src/styles.sass',
    '      visibility: hidden\n    &:hover, &:focus-within\n      .row-actions',
    '      visibility: visible\n    &:hover, &:focus-within\n      .row-actions',
    ['browser-library-rows'],
  ],
  [
    'library row actions not shown on keyboard focus',
    'src/styles.sass',
    '    &:hover, &:focus-within\n      .row-actions',
    '    &:hover\n      .row-actions',
    ['browser-library-rows'],
  ],
  [
    'library row name greyed on hover',
    'src/styles.sass',
    '      &:hover\n        background: none\n        color: inherit\n',
    '',
    ['browser-library-rows'],
  ],
  [
    'library row hover tint not the current one',
    'src/styles.sass',
    '    &:hover\n      background: color.change($primary, $alpha: 0.1)',
    '    &:hover\n      background: color.change($primary, $alpha: 0.3)',
    ['browser-library-rows'],
  ],
  [
    'library row actions hidden on touch',
    'src/styles.sass',
    '@media (hover: none) and (pointer: coarse)',
    '@media (hover: none) and (pointer: none)',
    ['browser-library-rows'],
  ],
  [
    'library row shorter than its actions',
    'src/styles.sass',
    '    min-height: $control-h\n',
    '',
    ['browser-row-actions'],
  ],
  [
    'library row a little shorter than its actions',
    'src/styles.sass',
    '    min-height: $control-h\n',
    '    min-height: 1.4em\n',
    ['browser-row-actions'],
  ],
  [
    'library row actions offset above the row',
    'src/styles.sass',
    '      top: 0\n      bottom: 0\n      display: flex',
    '      top: -6px\n      bottom: 0\n      display: flex',
    ['browser-row-actions'],
  ],
  [
    'library row actions backdrop collapsed to the toolbar',
    'src/styles.sass',
    '      align-self: stretch\n      margin-block: 0\n',
    '      margin-block: 0\n',
    ['browser-row-actions'],
  ],
  [
    'library row actions backdrop centred by the shared toolbar margins',
    'src/styles.sass',
    '      align-self: stretch\n      margin-block: 0\n',
    '      align-self: stretch\n',
    ['browser-row-actions'],
  ],
  [
    'Live letter plays the receive channel of the render snapshot',
    'src/patch.tsx',
    'if (out && live) playScene(sid)',
    'if (out && live) MidiIO.sendCC(...followMessage(sid, snap.settings.rc))',
    ['browser-module-wire'],
  ],
  [
    'a handler reads the render snapshot',
    'src/patch.tsx',
    'if (out && live) playScene(sid)',
    'if (out && live && snap.settings.rc >= 0) playScene(sid)',
    ['ui-guards'],
  ],
  [
    'settings written whole go out as one unnamed parameter',
    'src/context.tsx',
    'if (path.length === 1) {',
    'if (path.length === -1) {',
    ['browser-module-wire'],
  ],
  [
    'paramMessage sends a value that is not a number',
    'src/utils/syncMessages.ts',
    'if (!Number.isInteger(val))',
    'if (Number.isNaN(val))',
    ['sync-messages'],
  ],
  [
    'getParamMidiCc maps an unknown parameter',
    'src/utils/paramsHelpers.ts',
    'if (index < 0) throw',
    'if (index < -1) throw',
    ['sync-messages'],
  ],
  [
    'getParamMeta describes an unknown parameter',
    'src/utils/paramsHelpers.ts',
    'if (!(id in paramTitle)) throw',
    'if (id === undefined) throw',
    ['sync-messages'],
  ],
  [
    'sendCC masks a byte it should refuse',
    'src/midi-io.ts',
    'isByte(number, 0x7f) && isByte(value, 0x7f)',
    'isByte(number, 0x7f)',
    ['midi-queue'],
  ],
  [
    'Sine patch leaves the scenes without their LFO',
    'src/monitor/stimulusMessages.ts',
    "paramMessage('lfo', sid, 0, 0, patch.scenes[sid].lfo)",
    "paramMessage('lfo', sid, 0, 0, 0)",
    ['tuning'],
  ],
  [
    'Clean state put back at its own values',
    'src/monitor/stimulusMessages.ts',
    'settingMessage(id, settings[id])',
    'settingMessage(id, 64)',
    ['tuning'],
  ],
  [
    'a held stimulus ends without the CRC',
    'src/monitor/stimuli.ts',
    'void sendCrc32()',
    '',
    ['browser-module-wire'],
  ],
  [
    'leaving the Monitor keeps the held stimuli',
    'src/monitor/StimuliPanel.tsx',
    'if (!visible) return\n    return () => {',
    'if (!visible) return\n    return () => {\n      return',
    ['browser-module-wire'],
  ],
  [
    'manual: the patch share link claimed in the Patch bar',
    'public/manual-doc.html',
    'data-ctl="patch-library:sharePatch" data-icon="link" title="share link"></span> copia un link',
    'data-ctl="patch-bar:sharePatch" data-icon="link" title="share link"></span> copia un link',
    ['browser-manual-ui'],
  ],
  [
    'patch library share button drawn with another icon',
    'src/patch-library.tsx',
    'icon="link"\n                    label="share link"',
    'icon="export"\n                    label="share link"',
    ['browser-manual-ui'],
  ],
  [
    'Live button gone from the Patch bar',
    'src/patch.tsx',
    '<LiveButton />',
    '',
    ['browser-manual-ui'],
  ],
  [
    'Patch bar Library button renamed',
    'src/patch.tsx',
    '            Library\n',
    '            Patches\n',
    ['browser-manual-ui'],
  ],
  [
    'manual: a control named as plain text, not data-ctl',
    'public/manual-doc.html',
    '<span class="ui uictl" data-ctl="instrument-bar:browse">Library</span> abre la biblioteca.',
    '<span class="ui">Library</span> abre la biblioteca.',
    ['manual-ui-refs'],
  ],
  [
    'manual: a control reference loses its target',
    'public/manual-doc.html',
    '<span class="uictl" data-ctl="instrument-library:import" data-icon="import"',
    '<span class="uictl" data-icon="import"',
    ['manual-ui-refs', 'browser-manual-ui'],
  ],
  [
    'manual: a button glyph printed instead of the icon',
    'public/manual-doc.html',
    '<span class="uictl" data-ctl="instrument-library:import" data-icon="import" title="import"></span>',
    '🔗',
    ['manual-ui-refs'],
  ],
  [
    'manual draws no icon for a control',
    'public/manual-doc/ui-ref.js',
    'el.prepend(svg)',
    '',
    ['browser-manual-ui'],
  ],
  [
    'a browser suite outside BROWSER_SUITES goes unreported',
    'scripts/suites.mjs',
    '/^scripts\\/test-browser.*\\.mjs$/.test(f) && !listed.has(f)',
    '/^scripts\\/test-browser.*\\.mjs$/.test(f) && false',
    ['suite-wiring'],
  ],
  [
    'a browser suite that wrote no coverage goes unreported',
    'scripts/suites.mjs',
    '(f) => !names.includes(f)',
    '(f) => !f',
    ['suite-wiring'],
  ],
  [
    'fw gate: a CC the target lacks still goes out',
    'src/midi-io.ts',
    'if (!ccKnownBy(currentTarget().version, channel, number)) {',
    'if (false) {',
    ['fw-gate', 'browser-fw-gate'],
  ],
  [
    'fw gate: a held-back CC goes uncounted',
    'src/midi-io.ts',
    '    fwTargetUi.dropped++\n',
    '',
    ['fw-gate'],
  ],
  [
    'fw gate: main does not know an unreleased feature',
    'src/utils/fwFeatures.ts',
    "  target === 'main' ||\n",
    '  false ||\n',
    ['fw-gate'],
  ],
  [
    'fw gate: a release knows only what came before it',
    'src/utils/fwFeatures.ts',
    'versionOrder(since) <= versionOrder(target)',
    'versionOrder(since) < versionOrder(target)',
    ['fw-gate'],
  ],
  [
    'fw gate: an unreleased feature counts as released',
    'src/utils/fwFeatures.ts',
    "since !== 'next' && versionOrder",
    'versionOrder',
    ['fw-gate'],
  ],
  [
    'fw gate: a CC in no table passes as CC1',
    'src/utils/fwFeatures.ts',
    "  if (name !== undefined) return { kind: 'performance', name }\n",
    "  return { kind: 'performance', name: name ?? 'MOD_W_CC' }\n",
    ['fw-gate'],
  ],
  [
    'fw gate: a CC the firmware handles is missing from the registry',
    'src/utils/fwFeatures.ts',
    "  GLOBAL_LFO_CC: [GLOBAL_LFO_CC, 'v2.0'],\n",
    '',
    ['fw-gate'],
  ],
  [
    'fw gate: a setting tagged a release early',
    'src/utils/fwFeatures.ts',
    "  sp: 'v2.7',",
    "  sp: 'v2.6',",
    ['fw-gate'],
  ],
  [
    'fw gate: a command tagged as always there',
    'src/utils/fwFeatures.ts',
    "  RELEASE_W: 'v2.5',",
    "  RELEASE_W: 'v2.0',",
    ['fw-gate'],
  ],
  [
    'fw gate: the CRC hashes settings the target lacks',
    'src/utils/syncMessages.ts',
    '    settings: settingsAsKnownBy(target, state.settings),\n',
    '    settings: state.settings,\n',
    ['fw-gate'],
  ],
  [
    'fw gate: the CRC projection drops known settings',
    'src/utils/fwFeatures.ts',
    'if (!knows(target, PARAM_SINCE[id]))',
    'if (knows(target, PARAM_SINCE[id]))',
    ['fw-gate'],
  ],
  [
    'fw target: telemetry does not win',
    'src/utils/fwTarget.ts',
    "if (typeof telemetry === 'string' && VERSION_RE.test(telemetry))",
    'if (false)',
    ['fw-gate'],
  ],
  [
    'fw target: a main pick loses to telemetry',
    'src/utils/fwTarget.ts',
    "  if (saved?.version === 'main')\n",
    '  if (false)\n',
    ['fw-gate'],
  ],
  [
    'fw target: an unstamped image taken as the stable',
    'src/utils/fwTarget.ts',
    'version: saved.version ?? FW_FIRST,',
    'version: saved.version ?? stable,',
    ['fw-gate'],
  ],
  [
    'fw target: a saved target from nowhere accepted',
    'src/utils/fwTarget.ts',
    "(r.from === 'flash' || r.from === 'read' || r.from === 'pick')",
    'true',
    ['fw-gate'],
  ],
  [
    'fw target: two stamps read as the first',
    'src/flasher/firmwareCatalog.ts',
    'return hits.length === 1 ?',
    'return hits.length >= 1 ?',
    ['fw-gate'],
  ],
  [
    'fw gate: a locked slider stays enabled',
    'src/slider.tsx',
    '        disabled={!!locked}\n',
    '',
    ['browser-fw-gate'],
  ],
  [
    'fw gate: a locked slider does not say why',
    'src/slider.tsx',
    'data-title={locked ?? dataTitle ??',
    'data-title={dataTitle ??',
    ['browser-fw-gate'],
  ],
  [
    'fw gate: a locked dropdown stays enabled',
    'src/dropdown.tsx',
    '        disabled={!!locked}\n',
    '',
    ['browser-fw-gate'],
  ],
  [
    'fw gate: a Module firmware pick is not kept',
    'src/flasher/FwTargetSelect.tsx',
    "if (isTargetVersion(v)) saveTarget(v, 'pick')",
    'void v',
    ['browser-fw-gate'],
  ],
  [
    'fw target: a flash leaves the target where it was',
    'src/flasher/FirmwareFlasher.tsx',
    "      saveTarget(isTargetVersion(version) ? version : null, 'flash')\n",
    '',
    ['browser-flash'],
  ],
  [
    'fw stamp: a variant build reads as unstamped',
    'src/utils/fwStamp.ts',
    'FW_STAMP_BODY}\\\\0',
    "FW_STAMP_BODY.split('(?:')[0]})\\\\0",
    ['fw-gate', 'catalog'],
  ],
  [
    'fw stamp: the variant name is dropped',
    'src/utils/fwStamp.ts',
    '  variant: m[3],',
    "  variant: '',",
    ['fw-gate', 'frames'],
  ],
  [
    'telemetry: identity frames are dropped',
    'src/monitor/frames.ts',
    'return len > 0 && len <= IDENTITY_MAX_LEN',
    'return false',
    ['frames'],
  ],
  [
    'Read module: the stamp scan stops at four pages',
    'src/utils/ispFlasher.ts',
    'export const STAMP_SCAN = 16 * PAGE',
    'export const STAMP_SCAN = 4 * PAGE',
    ['catalog'],
  ],
  [
    'fw target: a module read leaves the target where it was',
    'src/flasher/FirmwareFlasher.tsx',
    "if (r.app !== null) saveTarget(r.appStamp?.version ?? null, 'read')",
    'void 0',
    ['browser-flash'],
  ],
  [
    'fw gate: a setting with no version tag',
    'src/utils/fwFeatures.ts',
    "  qz: 'v2.0',\n",
    '',
    ['typecheck'],
  ],
  [
    'fw gate: a command with no version tag',
    'src/utils/fwFeatures.ts',
    "  RELEASE_W: 'v2.5',\n",
    '',
    ['typecheck'],
  ],
]

const picked = process.argv.slice(2)
const run = picked.length
  ? MUTATIONS.filter(([name]) => picked.some((p) => name.includes(p)))
  : MUTATIONS
if (!run.length) {
  console.error(`no mutation matches ${picked.join(', ')}`)
  process.exit(2)
}
const suite = (name) => {
  const s = [...SUITES, ...BROWSER_SUITES].find(([n]) => n === name)
  if (!s)
    throw new Error(`test-mutations: no suite named ${name} in suites.mjs`)
  return s
}

// a copy of the tracked tree: a killed run never leaves a mutant in the checkout
const work = mkdtempSync(join(tmpdir(), 'cv2612-mut-'))
process.on('exit', () => rmSync(work, { recursive: true, force: true }))
const tracked = spawnSync(
  'git',
  ['ls-files', '-z', '-co', '--exclude-standard'],
  { cwd: ROOT, encoding: 'utf8' },
)
const files = tracked.stdout.split('\0').filter(Boolean)
if (tracked.status || !files.length)
  throw new Error('test-mutations: git ls-files listed nothing')
for (const f of files) cpSync(join(ROOT, f), join(work, f), { recursive: true })
symlinkSync(join(ROOT, 'node_modules'), join(work, 'node_modules'))

const errors = []
const survived = []
let killed = 0
for (const [name, file, from, to, suites] of run) {
  const path = join(work, file)
  const src = readFileSync(path, 'utf8')
  const n = src.split(from).length - 1
  if (n !== 1) {
    errors.push(
      `${name}: text found ${n} times in ${file}, mutation not applied`,
    )
    continue
  }
  writeFileSync(path, src.replace(from, to))
  let by = null
  let broken = null
  try {
    for (const s of suites) {
      const [, cmd, ...args] = suite(s)
      const r = spawnSync(cmd, args, { cwd: work, encoding: 'utf8' })
      const out = r.stdout + r.stderr
      if (r.status === 0) continue
      // a mutant that cannot even load proves nothing about the assertions
      if (/SyntaxError|ERR_MODULE_NOT_FOUND|ReferenceError/.test(out))
        broken = `${s}: ${out.match(/\w*Error.*$/m)?.[0]}`
      else by = s
      break
    }
  } finally {
    writeFileSync(path, src)
  }
  if (broken) errors.push(`${name}: the mutant does not load (${broken})`)
  else if (by) {
    killed++
    console.log(`killed   ${name} (${by})`)
  } else survived.push(`${name}: ${suites.join(', ')} still pass`)
}
for (const e of errors) console.log(`ERROR    ${e}`)
for (const s of survived) console.log(`SURVIVED ${s}`)
console.log(
  `${killed} of ${run.length} mutations killed, ${survived.length} survived, ${errors.length} errors`,
)
process.exit(errors.length || survived.length || !run.length ? 1 : 0)
