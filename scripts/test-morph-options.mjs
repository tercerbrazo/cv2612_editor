// The Morph panel's logic (src/utils/morphOptions.ts) against the firmware's table (morphOptions.gen.ts):
// every option change lands on a code the module plays, presets read back by name, invalid codes refused.
import assert from 'node:assert/strict'
import { LANGS } from '../src/utils/lang.ts'
import {
  MORPH_OPTS_FACTORY,
  MORPH_OPTS_FIELDS,
  MORPH_OPTS_VALID,
  MORPH_PRESETS,
} from '../src/utils/morphOptions.gen.ts'
import {
  fieldOf,
  fixedBy,
  isMorphOptsValid,
  MENU_TEXT,
  morphOptsLabel,
  OPTION,
  OPTION_ROWS,
  PRESET_LABEL,
  presetOf,
  setField,
  valueLabel,
  valueNames,
} from '../src/utils/morphOptions.ts'
import {
  getParamOptions,
  isOfferedSetting,
  isParamValue,
} from '../src/utils/paramsHelpers.ts'

let passed = 0
const ok = (name) => {
  passed++
  console.log(`ok - ${name}`)
}
const FIELDS = Object.keys(MORPH_OPTS_FIELDS)

// the fields rebuild each valid code, and no two valid codes read the same
{
  const seen = new Set()
  for (const c of MORPH_OPTS_VALID) {
    const back = FIELDS.reduce(
      (acc, f) => acc | (fieldOf(c, f) << MORPH_OPTS_FIELDS[f].shift),
      0,
    )
    assert.equal(back, c, `code ${c} is not its fields`)
    seen.add(FIELDS.map((f) => fieldOf(c, f)).join())
  }
  assert.equal(seen.size, MORPH_OPTS_VALID.length)
  ok('fieldOf reads each field of every valid code back')
}

// from every valid code, every value of every option lands on a valid code with that value
{
  let moves = 0
  for (const c of MORPH_OPTS_VALID)
    for (const f of FIELDS)
      for (let v = 0; v < valueNames(f).length; v++) {
        const next = setField(c, f, v)
        if (next === undefined) {
          assert.ok(
            !MORPH_OPTS_VALID.some((x) => fieldOf(x, f) === v),
            `${f}=${v} from ${c}: refused though a valid code has it`,
          )
          continue
        }
        moves++
        assert.ok(isMorphOptsValid(next), `${f}=${v} from ${c}: ${next}`)
        assert.equal(fieldOf(next, f), v, `${f}=${v} from ${c}: ${next}`)
        // changing nothing changes nothing; a valid change touches only that field
        const direct =
          (c &
            ~(
              ((1 << MORPH_OPTS_FIELDS[f].bits) - 1) <<
              MORPH_OPTS_FIELDS[f].shift
            )) |
          (v << MORPH_OPTS_FIELDS[f].shift)
        if (isMorphOptsValid(direct))
          assert.equal(
            next,
            direct,
            `${f}=${v} from ${c}: ${next}, want ${direct}`,
          )
        // otherwise the one valid code that keeps the most other fields: never a tie
        const kept = (x) =>
          FIELDS.filter((g) => g !== f && fieldOf(x, g) === fieldOf(c, g))
            .length
        const pool = MORPH_OPTS_VALID.filter((x) => fieldOf(x, f) === v)
        const most = Math.max(...pool.map(kept))
        assert.equal(
          kept(next),
          most,
          `${f}=${v} from ${c}: ${next} keeps ${kept(next)} fields, ${most} possible`,
        )
        assert.equal(
          pool.filter((x) => kept(x) === most).length,
          1,
          `${f}=${v} from ${c}: several codes keep ${most} fields`,
        )
      }
  assert.ok(moves > MORPH_OPTS_VALID.length * OPTION_ROWS.length)
  ok(`setField: ${moves} option changes, each to a code the module plays`)
}

// turning keep on from next note / jump: the timing options fall back to the only ones keep plays
{
  const scenesNote = MORPH_PRESETS.find(
    (p) => p.id === 'glide-struct-note',
  ).code
  const kept = setField(scenesNote, 'keep', 1)
  assert.equal(fieldOf(kept, 'keep'), 1)
  assert.equal(fieldOf(kept, 'al_switch'), 0)
  assert.equal(fieldOf(kept, 'mdf'), 0)
  assert.equal(
    fieldOf(kept, 'zone'),
    fieldOf(scenesNote, 'zone'),
    'the zone stays',
  )
  ok('keep on resets the algorithm switch and MUL/DT/FB, keeps the zone')
}

// presets: names, the factory one, Custom for the rest
{
  assert.equal(presetOf(MORPH_OPTS_FACTORY), 'sweep')
  assert.deepEqual(
    Object.keys(PRESET_LABEL).sort(),
    MORPH_PRESETS.map((p) => p.id).sort(),
  )
  for (const p of MORPH_PRESETS) {
    assert.ok(isMorphOptsValid(p.code), p.id)
    for (const l of LANGS)
      assert.equal(morphOptsLabel(p.code, l), PRESET_LABEL[p.id][l])
  }
  const custom = MORPH_OPTS_VALID.filter((c) => !presetOf(c))
  assert.equal(custom.length, MORPH_OPTS_VALID.length - MORPH_PRESETS.length)
  for (const c of custom)
    for (const l of LANGS)
      assert.ok(
        morphOptsLabel(c, l).startsWith(`${MENU_TEXT.custom[l]}: `),
        morphOptsLabel(c, l),
      )
  ok(
    'presets read back by name in both languages; every other valid code is Custom',
  )
}

// labels: one per value of every option, in both languages, none empty; every field has its row
{
  for (const f of FIELDS)
    for (const l of LANGS) {
      assert.ok(OPTION[f].label[l] && OPTION[f].help[l], `${f} ${l}`)
      for (let v = 0; v < valueNames(f).length; v++)
        assert.ok(valueLabel(f, v)[l], `${f} value ${v} has no ${l} label`)
    }
  assert.deepEqual([...OPTION_ROWS].sort(), [...FIELDS].sort())
  ok('every option value has a label in both languages, and every field a row')
}

// greyed rows: keep on fixes the timing rows, keep off fixes velocity; nothing else is ever fixed
{
  for (const c of MORPH_OPTS_VALID) {
    const keep = fieldOf(c, 'keep') === 1
    const want = {
      zone: undefined,
      al_switch: keep ? 'keep' : undefined,
      keep: undefined,
      velocity: keep ? undefined : 'keep',
      mdf: keep ? 'keep' : undefined,
    }
    for (const f of FIELDS)
      assert.equal(
        fixedBy(c, f),
        want[f],
        `code ${c}: ${f} fixed by ${fixedBy(c, f)}`,
      )
  }
  ok(
    `fixedBy: ${MORPH_OPTS_VALID.length} codes, each row greyed exactly when keep fixes it`,
  )
}

// the setting: offered and accepted exactly when the firmware plays it
{
  const offered = getParamOptions('mopt').map((o) => o.value)
  assert.deepEqual(offered, [...MORPH_OPTS_VALID])
  for (let v = 0; v < 128; v++) {
    const valid = MORPH_OPTS_VALID.includes(v)
    assert.equal(isParamValue('mopt', v), valid, `isParamValue(${v})`)
    assert.equal(isOfferedSetting('mopt', v), valid, `isOfferedSetting(${v})`)
  }
  ok('mopt: links, files and saved state take exactly the valid codes')
}

console.log(`${passed} passed`)
