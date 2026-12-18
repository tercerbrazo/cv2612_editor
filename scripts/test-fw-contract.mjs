// Nothing the editor holds or sends that the firmware does not store and play. The firmware side is
// measured (fwContract.gen.ts, from its MIDI input); the editor side is enumerated from its own tables.
import assert from 'node:assert/strict'
import {
  ChannelParamEnum,
  OperatorParamEnum,
  SceneParamEnum,
  SettingParamEnum,
} from '../src/enums.ts'
import {
  FW_PATCH_CC,
  FW_PATCH_STORE,
  FW_SETTINGS,
} from '../src/utils/fwContract.gen.ts'
import { getParamMeta, isParamValue } from '../src/utils/paramsHelpers.ts'
import { paramMessage } from '../src/utils/syncMessages.ts'

// held and sent, but the firmware stores it without playing it: the owner's call, printed every run
const STORED_NOT_PLAYED = {
  PORTAMENTO:
    'dead setting, portamento not implemented: no UI control, but files, links and saved states may carry 0-127 and SYNC sends it',
}

const errors = []
const fail = (msg) => errors.push(msg)

// --- patch: every (scene, voice, operator, field) the editor can send ---
const fwByCc = new Map(
  FW_PATCH_CC.map(([ch, cc, hits]) => [`${ch},${cc}`, hits]),
)
const sent = []
for (const sid of [0, 1, 2, 3]) {
  for (const id of Object.values(SceneParamEnum)) sent.push([id, sid, 0, 0])
  for (const cid of [0, 1, 2, 3, 4, 5]) {
    for (const id of Object.values(ChannelParamEnum))
      sent.push([id, sid, cid, 0])
    for (const op of [0, 1, 2, 3])
      for (const id of Object.values(OperatorParamEnum))
        sent.push([id, sid, cid, op])
  }
}
// routing goes out once per voice, as scene A's
for (const cid of [0, 1, 2, 3, 4, 5]) sent.push(['lr', 0, cid, 0])

const usedCc = new Set()
for (const [id, sid, cid, op] of sent) {
  const [ch, cc] = paramMessage(id, sid, cid, op, 0)
  const key = `${ch},${cc}`
  usedCc.add(key)
  const hits = fwByCc.get(key)
  const where = `${id} scene ${sid} voice ${cid} op ${op} (ch ${ch} CC ${cc})`
  if (!hits) {
    fail(`${where}: the firmware writes nothing for this CC`)
    continue
  }
  const chipWide = id === 'lfo'
  const lands = hits.some(
    ([pid, hcid, hop, field]) =>
      field === id &&
      pid === sid &&
      hcid === (chipWide ? -1 : cid) &&
      hop === op,
  )
  if (!lands)
    fail(`${where}: the firmware writes ${JSON.stringify(hits)} instead`)
}

const fields = Object.keys(FW_PATCH_STORE)
const editorFields = [...new Set(sent.map(([id]) => id))]
assert.deepEqual(
  [...editorFields].sort(),
  [...fields].sort(),
  'the patch fields the editor sends are the ones the firmware stores',
)
for (const id of editorFields) {
  const { max } = getParamMeta(id)
  const store = FW_PATCH_STORE[id]
  for (let v = 0; v <= Math.max(127, getParamMeta(id).max); v++) {
    if (!isParamValue(id, v)) continue
    const [, , data] = paramMessage(id, 0, 0, 0, v)
    if (store[data] !== v)
      fail(`${id} ${v}: sent as ${data}, the firmware stores ${store[data]}`)
  }
  if (max !== store[127])
    fail(`${id}: the editor goes to ${max}, the firmware to ${store[127]}`)
}

// --- settings: every value a state may hold is stored as itself and changes what the module plays ---
assert.deepEqual(
  Object.keys(SettingParamEnum).sort(),
  Object.keys(FW_SETTINGS).sort(),
  'the settings the editor holds are the ones the firmware stores',
)
let held = 0
for (const [name, id] of Object.entries(SettingParamEnum)) {
  const fw = FW_SETTINGS[name]
  const [, cc] = paramMessage(id, 0, 0, 0, getParamMeta(id).min)
  if (cc !== fw.cc)
    fail(`${name}: the editor sends CC ${cc}, the firmware reads CC ${fw.cc}`)
  for (let v = 0; v <= Math.max(127, getParamMeta(id).max); v++) {
    if (!isParamValue(id, v)) continue
    held++
    const [, , data] = paramMessage(id, 0, 0, 0, v)
    if (fw.store[data] !== v)
      fail(`${name} ${v}: the firmware stores ${fw.store[data]}`)
  }
  const honoured = fw.store.filter((s, v) => s === v).length
  const accepted = [...Array(128).keys()].filter((v) =>
    isParamValue(id, v),
  ).length
  if (accepted !== honoured)
    console.log(
      `note - ${name}: the editor accepts ${accepted} values, the firmware keeps ${honoured} as sent`,
    )
  if (!fw.plays && !(name in STORED_NOT_PLAYED))
    fail(`${name}: the firmware stores it but nothing it outputs changes`)
  if (fw.plays && name in STORED_NOT_PLAYED)
    fail(
      `${name}: listed as not played, but the firmware's output changes with it now`,
    )
}
for (const [name, why] of Object.entries(STORED_NOT_PLAYED))
  console.log(`FINDING - ${name}: stored, not played by the firmware (${why})`)

const fwOnly = [...fwByCc.keys()].filter((k) => !usedCc.has(k))
console.log(
  `ok - ${sent.length} patch sends on ${usedCc.size} CCs land where the firmware puts them; ${fwOnly.length} more CCs the firmware reads and the editor never sends`,
)
console.log(
  `ok - ${editorFields.length} patch fields and ${Object.keys(SettingParamEnum).length} settings, ${held} setting values, held to what the firmware stores`,
)
if (errors.length) {
  for (const e of errors) console.log(`FAIL ${e}`)
  process.exit(1)
}
