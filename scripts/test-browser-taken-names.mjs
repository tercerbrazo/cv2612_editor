// A name typed for a new, renamed or saved-as instrument or patch that another one already has
// gets " (2)", " (3)"... as an import does, with no dialog; renaming to its own name keeps it.
import assert from 'node:assert/strict'
import { TITLE } from '../src/section-actions.ts'
import { startBrowser, until } from './browser-harness.mjs'

const b = await startBrowser({
  port: Number(process.env.BROWSER_TEST_PORT) || 4617,
})
const { js, cdp } = b
// every prompt answers the next queued name; confirm or alert would end the run (the harness)
await cdp('Page.addScriptToEvaluateOnNewDocument', {
  source: `window.__answers = []; window.prompt = () => window.__answers.shift() ?? null`,
})
await cdp('Page.navigate', { url: `${b.origin}/` })
await until(
  'the editor',
  () =>
    js(
      `!!document.querySelector('button[title="${TITLE.browse}"]') && !document.querySelector('.tab-notice')`,
    ),
  30000,
)

// the names the editor shows: the Instrument and Patch pickers list every entry
const saved = () =>
  js(
    `(() => { const names = (sel) => [...document.querySelectorAll(sel + ' option')].map((o) => o.textContent).filter((t) => t !== '—'); return { library: names('section.instrument nav.section-bar > select'), patches: names('select[aria-label=patch]') } })()`,
  )
const dupes = (names) => names.filter((n, i) => names.indexOf(n) !== i)
const failures = []
// presses `button` (a CSS selector, inside the entry named `entry` if given) answering `answer`
const act = async (what, list, button, answer, expect, entry) => {
  const before = await saved()
  await js(`window.__answers.push(${JSON.stringify(answer)})`)
  const pressed = await js(
    `(() => { const scope = ${entry ? `[...document.querySelectorAll('nav.instrument-entry')].find((n) => n.querySelector('a')?.dataset.name === ${JSON.stringify(entry)})` : 'document'}; const b = scope?.querySelector(${JSON.stringify(button)}); b?.click(); return !!b })()`,
  )
  assert.ok(pressed, `fixture: ${what}: its button ${button} is on screen`)
  const after = await until(`${what} saved`, async () => {
    const s = await saved()
    return JSON.stringify(s) !== JSON.stringify(before) ? s : null
  }).catch(() => null)
  const names = after?.[list] ?? before[list]
  if (!names.includes(expect))
    failures.push(
      `${what} as "${answer}": no ${list} entry named "${expect}" (${list}: ${names.join(', ')})`,
    )
  if (dupes(names).length)
    failures.push(
      `${what} as "${answer}": two ${list} entries share ${dupes(names).join(', ')}`,
    )
}
// renaming to the name it already has changes nothing, so nothing is saved
const keeps = async (what, list, button, answer, entry) => {
  await js(`window.__answers.push(${JSON.stringify(answer)})`)
  await js(
    `[...document.querySelectorAll('nav.instrument-entry')].find((n) => n.querySelector('a')?.dataset.name === ${JSON.stringify(entry)})?.querySelector(${JSON.stringify(button)})?.click()`,
  )
  await until('the answer taken', () =>
    js('window.__answers.length === 0 || null'),
  )
  const names = (await saved())[list]
  if (!names.includes(entry))
    failures.push(
      `${what} "${entry}" to its own name: it is now gone (${names.join(', ')})`,
    )
}

const start = await saved()
const factory = start.library[0]
const patch = start.patches[0]
assert.ok(
  factory && patch,
  'fixture: a library entry and a patch to clash with',
)

await js(`document.querySelector('button[title="${TITLE.browse}"]').click()`)
await until('the instrument library', () =>
  js(`!!document.querySelector('#browser') || null`),
)
const created = `${factory} (2)`
await act(
  'New instrument',
  'library',
  `button[title="${TITLE.createInstrument}"]`,
  factory,
  created,
)
await keeps(
  'Rename',
  'library',
  `button[title="${TITLE.renameInstrument}"]`,
  created,
  created,
)
await act(
  'Rename',
  'library',
  `button[title="${TITLE.renameInstrument}"]`,
  factory,
  created,
  created,
)
await act(
  'Duplicate (save as)',
  'library',
  `button[title="${TITLE.copyLibraryEntry}"]`,
  factory,
  `${factory} (3)`,
  created,
)
await js(
  `document.querySelector('#browser').closest('[role=dialog]').querySelector('button[title="Close"]').click()`,
)

await js(
  `document.querySelector('button[title="${TITLE.patchLibrary}"]').click()`,
)
await until('the patch library', () =>
  js(`!!document.querySelector('#patch-library') || null`),
)
await act(
  'New patch',
  'patches',
  `button[title="${TITLE.createPatch}"]`,
  patch,
  `${patch} (2)`,
)
await act(
  'Duplicate patch',
  'patches',
  `button[title="${TITLE.copyPatch}"]`,
  patch,
  `${patch} (3)`,
  patch,
)
await keeps(
  'Rename patch',
  'patches',
  `button[title="${TITLE.renamePatch}"]`,
  `${patch} (3)`,
  `${patch} (3)`,
)
await act(
  'Rename patch',
  'patches',
  `button[title="${TITLE.renamePatch}"]`,
  patch,
  `${patch} (3)`,
  `${patch} (3)`,
)

assert.deepEqual(failures, [], failures.join('\n'))
assert.deepEqual(b.exceptions, [], `page errors: ${b.exceptions.join(' | ')}`)
console.log(
  'ok - New, Rename and Duplicate with a taken name number it, for instruments and patches; no dialog',
)
await b.close()
process.exit(0)
