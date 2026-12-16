// Each algorithm drawing, traced wire by wire, routes the same operators as the chip model.
import assert from 'node:assert/strict'
import { ALGO_EDGES, carrierSlots } from '../src/audio/ym2612.js'
import {
  ALGORITHMS,
  algorithmCells,
  boxOwners,
  LINKS,
  STEP,
} from '../src/utils/algorithmAscii.ts'

const OPPOSITE = { u: 'd', d: 'u', l: 'r', r: 'l' }

// modulation edges [from, to] and carriers, read off the drawing
const trace = (al) => {
  const rows = algorithmCells(al)
  const owner = boxOwners(rows)
  const at = (x, y) => rows[y]?.[x] ?? ' '
  const seen = new Set()
  const edges = []
  const carriers = new Set()
  rows.forEach((r, y) => {
    r.forEach((ch, x) => {
      const key = `${x},${y}`
      if (!LINKS[ch] || owner[y][x] || seen.has(key)) return
      // one wire: every glyph reachable through matching links
      const outlets = new Set()
      const inlets = new Set()
      let open = false
      const stack = [[x, y]]
      seen.add(key)
      while (stack.length) {
        const [cx, cy] = stack.pop()
        for (const e of LINKS[at(cx, cy)]) {
          const [dx, dy] = STEP[e]
          const nx = cx + dx
          const ny = cy + dy
          const n = at(nx, ny)
          if (n === ' ') {
            // only a wire running off the end of its line is the output
            assert.ok(
              e === 'r' && nx >= rows[cy].length,
              `algorithm ${al}: the wire at ${cx},${cy} stops short going ${e}`,
            )
            open = true
            continue
          }
          const box = owner[ny]?.[nx]
          if (box) {
            assert.ok(
              LINKS[n]?.includes(OPPOSITE[e]),
              `algorithm ${al}: the wire at ${cx},${cy} meets box ${box} where it has no tap`,
            )
            // the wire meets the box on its right or bottom: the box drives it
            ;(e === 'l' || e === 'u' ? outlets : inlets).add(Number(box))
            continue
          }
          assert.ok(
            LINKS[n]?.includes(OPPOSITE[e]),
            `algorithm ${al}: '${at(cx, cy)}' at ${cx},${cy} points ${e} into '${n}'`,
          )
          const nk = `${nx},${ny}`
          if (!seen.has(nk)) {
            seen.add(nk)
            stack.push([nx, ny])
          }
        }
      }
      for (const o of outlets) for (const i of inlets) edges.push([o, i])
      if (open) for (const o of outlets) carriers.add(o)
    })
  })
  const sort = (a) => [...a].sort((p, q) => String(p).localeCompare(String(q)))
  return { edges: sort(edges), carriers: [...carriers].sort() }
}

assert.equal(ALGORITHMS.length, 8, 'eight algorithms')
for (const al of ALGORITHMS) {
  const { edges, carriers } = trace(al)
  const want = [...ALGO_EDGES[al]].sort((p, q) =>
    String(p).localeCompare(String(q)),
  )
  assert.deepEqual(edges, want, `algorithm ${al}: the drawing's wires`)
  assert.deepEqual(
    carriers,
    carrierSlots(al),
    `algorithm ${al}: the boxes wired to the output`,
  )
}
console.log(
  'algorithm-drawing: 8 drawings traced, wires and carriers match the chip model',
)
