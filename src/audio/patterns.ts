// octave-bounce sixteenths over Am F C G; minor chords take the minor third
const CHORDS: [root: number, third: number][] = [
  [45, 3],
  [41, 4],
  [48, 4],
  [43, 4],
]
export const ARPEGGIO = CHORDS.flatMap(([root, third]) =>
  [0, 0].flatMap(() => [0, 12, 7, 12, third, 12, 7, 12].map((i) => root + i)),
)
export const ARPEGGIO_BPM = 100
export const ARPEGGIO_STEP_S = 60 / ARPEGGIO_BPM / 4 // sixteenths
export const HELD_NOTE = [48]
