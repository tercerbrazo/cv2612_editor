// Writes src/theme.gen.ts and the changelog page's #theme-tokens from src/_theme.sass;
// test-colours.mjs fails while either is stale.
import { readFileSync, writeFileSync } from 'node:fs'
import { CHANGELOG_FILE } from '../src/flasher/firmwareCatalog.ts'
import { THEME_TOKENS_RE, THEME_TS, themeTokens, themeTs } from './theme.mjs'

writeFileSync(THEME_TS, themeTs())
console.log(`wrote ${THEME_TS.pathname}`)

const page = new URL(`../public${CHANGELOG_FILE}`, import.meta.url)
const html = readFileSync(page, 'utf8')
const blocks = html.match(THEME_TOKENS_RE)?.length ?? 0
if (blocks !== 1)
  throw new Error(`${page.pathname}: ${blocks} #theme-tokens blocks, want 1`)
writeFileSync(page, html.replace(THEME_TOKENS_RE, themeTokens()))
console.log(`wrote #theme-tokens in ${page.pathname}`)
