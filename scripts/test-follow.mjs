// Follow's CC1 puts the module's W exactly on the selected scene, on a channel the module hears.
import assert from 'node:assert/strict'
import { MidiChannelEnum } from '../src/enums.ts'
import { followMessage, releaseMessage } from '../src/utils/follow.ts'
import { restoreLastCell } from '../src/utils/lastCell.ts'
import { MOD_W_CC, SCENE_W_CC } from '../src/utils/morphScenes.gen.ts'

// the firmware, as an oracle: handle_cc (src/module_midi.cpp) then morph_segment / morph_zone (src/utils.h)
const fwModW = (val) => {
  const w = (val << 1) + (val >> 6) - 128
  return w === -44 ? -43 : w === 41 ? 42 : w
}
const morphSegment = (t) => {
  let pid
  if (t === -128) {
    pid = 0
    t = -42
  } else if (t < -42) {
    pid = 0
    t += 85
  } else if (t < 43) pid = 1
  else {
    pid = 2
    t -= 85
  }
  t *= 3
  return { pid, t: t > 0 ? t + 1 : t - 1 }
}
const morphZone = (t) => ((t + 128) * 4) >> 8
// lerp() returns its first scene at t <= -127 and its second at t == 127
const onScene = (w, k) => {
  const m = morphSegment(w)
  const lerped =
    (m.pid === k && m.t <= -127) || (m.pid === k - 1 && m.t === 127)
  return lerped && morphZone(w) === k
}

assert.equal(SCENE_W_CC.length, 4, 'one CC1 value per scene A-D')
for (let sid = 0; sid < 4; sid++) {
  const [ch, cc, val] = followMessage(sid, MidiChannelEnum.OMNI)
  const scene = 'ABCD'[sid]
  assert.equal(cc, MOD_W_CC, `scene ${scene}: Follow sends on the W CC`)
  assert.equal(ch, MidiChannelEnum.CH1, 'an OMNI module hears channel 1')
  assert.ok(val >= 0 && val <= 127, `scene ${scene}: ${val} is a data byte`)
  const w = fwModW(val)
  assert.ok(
    onScene(w, sid),
    `scene ${scene}: CC1 ${val} -> mod_w ${w} is not exactly on scene ${scene}`,
  )
  for (let other = 0; other < 4; other++)
    if (other !== sid)
      assert.ok(!onScene(w, other), `scene ${scene}: also on ${'ABCD'[other]}`)
}
assert.deepEqual(
  SCENE_W_CC.map((v) => fwModW(v)),
  [-128, -43, 42, 127],
  'the morph anchors the firmware lands on',
)
for (const rc of [
  MidiChannelEnum.CH1,
  MidiChannelEnum.CH5,
  MidiChannelEnum.CH14,
])
  assert.equal(
    followMessage(2, rc)[0],
    rc,
    `a module listening on channel ${rc + 1} gets CC1 there`,
  )
// Live off: RELEASE_W, CC116 on the firmware's commands channel 16, whatever the receive channel
assert.deepEqual(
  releaseMessage(),
  [15, 116, 0],
  'RELEASE_W goes out as BF 74 00',
)
// a saved last cell counts only while it is selected; junk and stale cells are ignored
const sel = [
  { sid: 1, cid: 0 },
  { sid: 3, cid: 2 },
]
assert.deepEqual(
  restoreLastCell(JSON.stringify({ sid: 3, cid: 2 }), sel),
  { sid: 3, cid: 2 },
  'the cell clicked last, still selected, comes back',
)
for (const raw of [
  null,
  '',
  '{',
  'null',
  '7',
  '"x"',
  JSON.stringify({ sid: 0, cid: 0 }),
  JSON.stringify({ sid: '3', cid: 2 }),
])
  assert.equal(restoreLastCell(raw, sel), null, `${raw} is ignored`)
console.log(
  `ok - follow: CC${MOD_W_CC} ${SCENE_W_CC.join('/')} lands exactly on scenes A-D, on the module's channel (OMNI: 1); a saved last cell counts only while selected`,
)
