// A name in JSX renders through UserName or ChannelName (src/user-name.tsx): isolated, so right-to-left
// text never reorders what is around it. <option> holds text only; bidi controls are stripped from names.
import assert from 'node:assert/strict'
import { readdirSync, readFileSync } from 'node:fs'

const SRC = new URL('../src/', import.meta.url)
// names that are not the user's: MIDI ports, checklist steps, firmware files
const NOT_USER_NAMES = new Set(['i.name', 'o.name', 'st.name', 'source.name'])
const files = readdirSync(SRC, { recursive: true }).filter((f) =>
  f.endsWith('.tsx'),
)
const bare = []
let isolated = 0
let options = 0
for (const f of files) {
  const lines = readFileSync(new URL(f, SRC), 'utf8').split('\n')
  lines.forEach((line, i) => {
    isolated += (line.match(/<(UserName|ChannelName)\b/g) ?? []).length
    for (const m of line.matchAll(
      /\{\s*([\w.[\]]+\.name|channelName\([^)]*\))\s*\}/g,
    )) {
      if (NOT_USER_NAMES.has(m[1])) continue
      const before = line.slice(0, m.index)
      // a template string or an attribute: text, not a rendered child
      if (before.endsWith('$') || /=\s*$/.test(before)) continue
      if (lines.slice(Math.max(0, i - 2), i).some((l) => /<option\b/.test(l))) {
        options++
        continue
      }
      bare.push(`${f}:${i + 1} ${m[0]}`)
    }
  })
}
assert.ok(files.length > 40, `read ${files.length} .tsx files`)
assert.deepEqual(
  bare,
  [],
  'a name renders bare: wrap it in <UserName name={...} /> or <ChannelName />',
)
assert.ok(isolated >= 9, `only ${isolated} isolated names found`)
console.log(
  `ok - names in JSX: ${isolated} isolated, ${options} in <option> text, 0 bare (${files.length} .tsx files)`,
)
