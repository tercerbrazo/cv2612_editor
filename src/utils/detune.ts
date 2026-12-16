// file/editor detune 0..7, 3 = centre; 7 is -0 on the chip, heard as 3 (Furnace's dtTable)
export const heardDetune = (det: number): number => (det === 7 ? 3 : det)
