// The Morph panel's logic (src/utils/morphOptions.ts) against the firmware's table (morphOptions.gen.ts):
// every option change lands on a code the module plays, presets read back by name, invalid codes refused.
import assert from 'node:assert/strict'
import {
  PLATEAU,
  RELEASE_CUT,
  RELEASE_MARK,
  SCENE_CUT,
  SCENE_MARK,
} from '../src/utils/morphMap.gen.ts'
import {
  AXIS_SPAN,
  axisX,
  KNOB_REACH,
  knobExample,
  morphMap,
  positionText,
  readAt,
} from '../src/utils/morphMap.ts'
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
    assert.equal(morphOptsLabel(p.code), PRESET_LABEL[p.id])
  }
  const custom = MORPH_OPTS_VALID.filter((c) => !presetOf(c))
  assert.equal(custom.length, MORPH_OPTS_VALID.length - MORPH_PRESETS.length)
  for (const c of custom) assert.match(morphOptsLabel(c), /^Custom: /)
  ok('presets read back by name; every other valid code is Custom')
}

// labels: one per value of every option, none empty; every field has its row
{
  for (const f of FIELDS) {
    assert.ok(OPTION[f].label && OPTION[f].help, f)
    for (let v = 0; v < valueNames(f).length; v++)
      assert.ok(valueLabel(f, v), `${f} value ${v} has no label`)
  }
  assert.deepEqual([...OPTION_ROWS].sort(), [...FIELDS].sort())
  ok('every option value has a label, and every field a row')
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

// the drawn map is the firmware's: each scene flat on its pure zone, cuts where structure switches
{
  const zoneCode = (name) =>
    MORPH_OPTS_VALID.find(
      (c) => valueNames('zone')[fieldOf(c, 'zone')] === name,
    )
  const cases = [
    ['NONE', RELEASE_MARK, RELEASE_CUT, 0],
    ['NARROW', SCENE_MARK, SCENE_CUT, PLATEAU.NARROW],
    ['WIDE', SCENE_MARK, SCENE_CUT, PLATEAU.WIDE],
  ]
  for (const [zone, marks, cuts, p] of cases) {
    const m = morphMap(zoneCode(zone))
    assert.deepEqual(m.marks, marks.map(axisX), `${zone}: marks`)
    assert.deepEqual(m.cuts, cuts.map(axisX), `${zone}: cuts`)
    m.shapes.forEach((pts, s) => {
      const flat = pts.filter(([, w]) => w === 1).map(([x]) => x)
      const lo = Math.max(0, axisX(marks[s] - p))
      const hi = Math.min(AXIS_SPAN, axisX(marks[s] + p))
      assert.deepEqual(flat, [lo, hi], `${zone} scene ${s}: pure zone`)
      for (const [x, w] of pts)
        assert.ok(
          x >= 0 && x <= AXIS_SPAN && (w === 0 || w === 1),
          `${zone} scene ${s}: point ${x},${w}`,
        )
    })
    // A holds to the left end and D to the right, each neighbour fading to 0 at the next pure zone
    assert.equal(m.shapes[0][0][0], 0, `${zone}: A from the left end`)
    assert.equal(
      m.shapes[3].at(-1)[0],
      AXIS_SPAN,
      `${zone}: D to the right end`,
    )
    for (let s = 0; s < 3; s++) {
      assert.equal(
        m.shapes[s].at(-1)[0],
        axisX(marks[s + 1] - p),
        `${zone}: scene ${s} fades out at the next pure zone`,
      )
      assert.deepEqual(
        m.shapes[s + 1][0],
        [axisX(marks[s] + p), 0],
        `${zone}: scene ${s + 1} fades in from the previous pure zone`,
      )
    }
  }
  assert.ok(
    PLATEAU.NARROW > 0 && PLATEAU.NARROW < PLATEAU.WIDE,
    'two pure-zone widths',
  )
  ok(
    'morph map: marks, pure zones and structure cuts as the firmware lays them out',
  )
}

{
  // the readout: what plays at a knob position, from the same map the lanes draw
  const codeOf = (want) =>
    MORPH_OPTS_VALID.find((c) =>
      Object.entries(want).every(
        ([f, v]) => valueNames(f)[fieldOf(c, f)] === v,
      ),
    )
  const scenes = codeOf({
    zone: 'NARROW',
    al_switch: 'AS_YOU_TURN',
    keep: 'OFF',
    mdf: 'JUMP_WITH_ALGORITHM',
  })
  const glide = codeOf({
    zone: 'NARROW',
    al_switch: 'NEXT_NOTE',
    keep: 'OFF',
    mdf: 'GLIDE',
  })
  const sweep = codeOf({
    zone: 'NONE',
    keep: 'OFF',
    mdf: 'GLIDE',
    al_switch: 'AS_YOU_TURN',
  })
  assert.ok(
    scenes !== undefined && glide !== undefined && sweep !== undefined,
    'the three readout codes exist',
  )
  const m = morphMap(scenes)
  const B = axisX(SCENE_MARK[1])
  const C = axisX(SCENE_MARK[2])
  assert.deepEqual(readAt(m, B).levels, [[1, 100]], 'on B: all B')
  assert.deepEqual(
    readAt(m, B + PLATEAU.NARROW).levels,
    [[1, 100]],
    'B pure zone edge: all B',
  )
  const lo = B + PLATEAU.NARROW
  const hi = C - PLATEAU.NARROW
  const quarter = Math.round(lo + (hi - lo) / 4)
  const q = readAt(m, quarter).levels
  assert.equal(
    q.length,
    2,
    `a quarter past B's zone: two scenes, got ${JSON.stringify(q)}`,
  )
  assert.ok(
    q[0][0] === 1 &&
      q[1][0] === 2 &&
      q[0][1] + q[1][1] === 100 &&
      Math.abs(q[0][1] - 75) <= 2,
    `a quarter past B's zone: ~75% B + 25% C, got ${JSON.stringify(q)}`,
  )
  assert.equal(
    readAt(m, axisX(SCENE_CUT[1]) - 1).structure,
    1,
    'left of the B|C cut: B structure',
  )
  assert.equal(
    readAt(m, axisX(SCENE_CUT[1])).structure,
    2,
    'on the B|C cut: C structure',
  )
  assert.deepEqual(readAt(m, 0).levels, [[0, 100]], 'left end: all A')
  assert.deepEqual(readAt(m, AXIS_SPAN).levels, [[3, 100]], 'right end: all D')
  assert.equal(readAt(m, AXIS_SPAN).structure, 3, 'right end: D structure')
  assert.match(
    positionText(scenes, B),
    /^Levels pure B · MUL\/DT\/FB from B · AL\/RS\/AM from B$/,
    'scenes on B',
  )
  assert.match(
    positionText(glide, quarter),
    /MUL\/DT\/FB like the levels · AL\/RS\/AM from B \(on the next note\)$/,
    'glide, per note: MUL follows the levels, AL on the next note',
  )
  assert.match(
    positionText(sweep, axisX(RELEASE_MARK[1]) + 1),
    /^Levels \d+% B \+ \d+% C/,
    'sweep: no pure zone past B',
  )
  for (const code of MORPH_OPTS_VALID)
    for (let x = 0; x <= AXIS_SPAN; x++) {
      const sum = readAt(morphMap(code), x).levels.reduce(
        (t, [, p]) => t + p,
        0,
      )
      assert.equal(sum, 100, `code ${code} at ${x}: the shares add to ${sum}`)
    }
  ok('morph readout: shares, structure and wording at a knob position')
}

{
  for (const code of MORPH_OPTS_VALID) {
    const m = morphMap(code)
    const k = knobExample(m)
    assert.ok(
      !m.marks.includes(k.at),
      `code ${code}: the example knob sits on a scene (${k.at})`,
    )
    const pure = readAt(m, k.at).levels.filter(([, p]) => p === 100)
    assert.deepEqual(
      pure,
      [],
      `code ${code}: the example knob is on a pure zone`,
    )
    assert.ok(
      k.at > m.marks[1] && k.at < m.marks[2],
      `code ${code}: the example knob is not between B and C (${k.at})`,
    )
    assert.ok(
      k.from >= 0 && k.to <= AXIS_SPAN && k.from < k.at && k.at < k.to,
      `code ${code}: the CV range ${k.from}..${k.to} does not hold the knob ${k.at} inside the axis`,
    )
  }
  const m = morphMap(MORPH_OPTS_VALID[0])
  const k = knobExample(m)
  assert.equal(
    k.to - k.at,
    Math.min(KNOB_REACH * (m.marks[2] - m.marks[1]), AXIS_SPAN - k.at),
    'the CV range reaches KNOB_REACH of the B-C gap, cut at the axis end',
  )
  ok(
    'PATCH+CV drawing: the example knob is off every scene and pure zone, its CV range inside the axis',
  )
}

console.log(`${passed} passed`)
