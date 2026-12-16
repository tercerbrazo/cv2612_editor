import { ALGO_EDGES } from '../audio/ym2612.js'

function _algorithmAscii(algorithm: number) {
  switch (algorithm) {
    case 0:
      return `



╔═╗ ╔═╗ ╔═╗ ╔═╗
║1╠═╣2╠═╣3╠═╣4╠══
╚═╝ ╚═╝ ╚═╝ ╚═╝



`
    case 1:
      return `

╔═╗
║1╠═╗
╚═╝ ║  ╔═╗  ╔═╗
    ╠══╣3╠══╣4╠══
╔═╗ ║  ╚═╝  ╚═╝
║2╠═╝
╚═╝

`
    case 2:
      return `

     ╔═╗
     ║1╠═╗
     ╚═╝ ║  ╔═╗
         ╠══╣4╠══
╔═╗  ╔═╗ ║  ╚═╝
║2╠══╣3╠═╝
╚═╝  ╚═╝

`
    case 3:
      return `

╔═╗  ╔═╗
║1╠══╣2╠═╗
╚═╝  ╚═╝ ║  ╔═╗
         ╠══╣4╠══
     ╔═╗ ║  ╚═╝
     ║3╠═╝
     ╚═╝

`
    case 4:
      return `

╔═╗  ╔═╗
║1╠══╣2╠═╗
╚═╝  ╚═╝ ║
         ╠══
╔═╗  ╔═╗ ║
║3╠══╣4╠═╝
╚═╝  ╚═╝

`
    case 5:
      return `
      ╔═╗
    ╔═╣2╠══╗
    ║ ╚═╝  ║
╔═╗ ║ ╔═╗  ║
║1╠═╬═╣3╠══╬══
╚═╝ ║ ╚═╝  ║
    ║ ╔═╗  ║
    ╚═╣4╠══╝
      ╚═╝`
    case 6:
      return `
 ╔═╗  ╔═╗
 ║1╠══╣2╠══╗
 ╚═╝  ╚═╝  ║
      ╔═╗  ║
      ║3╠══╬══
      ╚═╝  ║
      ╔═╗  ║
      ║4╠══╝
      ╚═╝`
    case 7:
      return `


╔═╗ ╔═╗ ╔═╗ ╔═╗
║1║ ║2║ ║3║ ║4║
╚╦╝ ╚╦╝ ╚╦╝ ╚╦╝
 ╚═══╩═╦═╩═══╝
       ║
       ╚══

`
    default:
      return 'no algorithm'
  }
}

const algorithmAscii = (algorithm: number) => {
  const str = _algorithmAscii(algorithm)
  return str.split('\n').slice(1).join('\n')
}

export default algorithmAscii

export const ALGORITHMS = ALGO_EDGES.map((_, al) => al)

// box-drawing glyph → the cell edges its lines reach: up, right, down, left
export const LINKS: Record<string, string> = {
  '═': 'rl',
  '║': 'ud',
  '╔': 'rd',
  '╗': 'ld',
  '╚': 'ur',
  '╝': 'ul',
  '╠': 'udr',
  '╣': 'udl',
  '╦': 'lrd',
  '╩': 'lru',
  '╬': 'udlr',
}
export const STEP: Record<string, [number, number]> = {
  u: [0, -1],
  d: [0, 1],
  l: [-1, 0],
  r: [1, 0],
}

// the drawing's cells, trimmed to the rows and columns that hold something
export const algorithmCells = (al: number): string[][] => {
  const rows = algorithmAscii(al)
    .split('\n')
    .map((l) => [...l])
  const used = rows.filter((r) => r.some((ch) => ch !== ' '))
  const left = Math.min(...used.map((r) => r.findIndex((ch) => ch !== ' ')))
  return used.map((r) => r.slice(left))
}

// each cell's operator digit: the box around a digit is the digit and its 8 neighbours
export const boxOwners = (rows: string[][]): (string | undefined)[][] => {
  const owner = rows.map((r) => r.map((): string | undefined => undefined))
  rows.forEach((r, y) => {
    r.forEach((ch, x) => {
      if (!/[1-4]/.test(ch)) return
      for (let dy = -1; dy <= 1; dy++)
        for (let dx = -1; dx <= 1; dx++)
          if (owner[y + dy] && x + dx >= 0 && x + dx < owner[y + dy].length)
            owner[y + dy][x + dx] = ch
    })
  })
  return owner
}
