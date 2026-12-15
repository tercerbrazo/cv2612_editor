// Writes src/theme.gen.ts from src/_theme.sass; test-colours.mjs fails while it is stale.
import { writeFileSync } from 'node:fs'
import { THEME_TS, themeTs } from './theme.mjs'

writeFileSync(THEME_TS, themeTs())
console.log(`wrote ${THEME_TS.pathname}`)
