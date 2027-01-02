// A name typed for a new, renamed or saved-as instrument or patch that another one already has
// gets " (2)", " (3)"... as an import does, with no dialog; renaming to its own name keeps it.
import assert from 'node:assert/strict'
import { TITLE } from '../src/section-actions.ts'
import { STORAGE_KEY } from '../src/utils/storage.ts'
import {
  LOAD_INSTRUMENT,
  sleep,
  startBrowser,
  TYPE_NAME,
  until,
} from './browser-harness.mjs'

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

// every entry's name, as saved
const saved = () =>
  js(
    `(() => { const s = JSON.parse(localStorage.getItem(${JSON.stringify(STORAGE_KEY.lastState)})); const names = (o) => Object.values(o ?? {}).map((e) => e.name); return { library: names(s?.library), patches: names(s?.patches) } })()`,
  )
const dupes = (names) => names.filter((n, i) => names.indexOf(n) !== i)
const failures = []
// presses `button` (a CSS selector), with the row named `entry` picked first if given
const press = async (button, entry) => {
  if (entry) {
    await js(
      `[...document.querySelectorAll('nav.instrument-entry > a')].find((a) => a.dataset.name === ${JSON.stringify(entry)})?.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true, detail: 1 }))`,
    )
    await until(`${entry} on the panel`, () =>
      js(
        `document.querySelector('.library-panel .item h3')?.textContent === ${JSON.stringify(entry)} || null`,
      ),
    )
  }
  const pressed = await js(
    `(() => { const b = document.querySelector(${JSON.stringify(button)}); b?.click(); return !!b })()`,
  )
  // Rename has no dialog: the answer is typed over the name
  if (
    button.includes(TITLE.renameInstrument) ||
    button.includes(TITLE.renamePatch)
  )
    await until('the name field', () => js(TYPE_NAME))
  return pressed
}
// presses it answering `answer`
const act = async (what, list, button, answer, expect, entry) => {
  const before = await saved()
  await js(`window.__answers.push(${JSON.stringify(answer)})`)
  const pressed = await press(button, entry)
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
  await press(button, entry)
  await until('the answer taken', () =>
    js('window.__answers.length === 0 || null'),
  )
  const names = (await saved())[list]
  if (!names.includes(entry))
    failures.push(
      `${what} "${entry}" to its own name: it is now gone (${names.join(', ')})`,
    )
}

// the open ones: nothing is saved before the first edit
const open = (section) =>
  js(
    `document.querySelector('section.${section} .bar-name')?.textContent ?? null`,
  )
const factory = await open('instrument')
const patch = await open('patch')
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
  'Duplicate a factory one',
  'library',
  `button[title="${TITLE.copyLibraryEntry}"]`,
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

// Save as names the copy in the bar; an edit that is already a sound of the library says so first
await js(`document.querySelector('#patch-library .x-button')?.click()`)
await js(`window.prompt = () => { throw new Error('a dialog') }`)
const bar = (sel) =>
  js(
    `document.querySelector('section.instrument nav.section-bar ${sel}')?.textContent ?? null`,
  )
const field = () =>
  js(
    `(() => { const i = document.activeElement; return i.matches('section.instrument .name-field input') ? [i.value, i.value.slice(i.selectionStart, i.selectionEnd)] : null })()`,
  )
const pressKey = async (k, code) => {
  for (const type of ['keyDown', 'keyUp'])
    await cdp('Input.dispatchKeyEvent', {
      type,
      key: k,
      code: k,
      windowsVirtualKeyCode: code,
      text: type === 'keyDown' && k === 'Enter' ? '\r' : undefined,
    })
  await sleep(100)
}
const SAVE_AS = `document.querySelector('section.instrument button[aria-label="save as…"]')`
const edit = async () => {
  await js(LOAD_INSTRUMENT('Harp'))
  await js(
    `(() => { const r = document.querySelectorAll('.channel .operator')[3].querySelectorAll('input[type=range]')[2]; Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(r, '99'); r.dispatchEvent(new Event('input', { bubbles: true })) })()`,
  )
  await until('Save as enabled', () => js(`!${SAVE_AS}.disabled || null`))
  await js(`${SAVE_AS}.click()`)
  return until('the name field', field)
}
assert.deepEqual(
  await edit(),
  ['Harp (2)', 'Harp (2)'],
  'a free name, selected',
)
assert.equal(await bar('.same-sound'), null, 'a new sound: no warning')
await pressKey('Escape', 27)
assert.equal(await bar('.bar-name'), 'Harp (*)', 'Escape adds nothing')
await js(`${SAVE_AS}.click()`)
await until('the name field again', field)
await cdp('Input.insertText', { text: 'Harp 99' })
await pressKey('Enter', 13)
assert.equal(
  await bar('.bar-name'),
  'Harp 99',
  'Enter: the cell plays the copy',
)
await edit()
assert.equal(
  await bar('.same-sound'),
  'Same sound as Harp 99',
  'the same edit again: warned while naming it',
)
await pressKey('Enter', 13)
assert.equal(await bar('.bar-name'), 'Harp (2)', 'and still saved if wanted')
assert.deepEqual(b.exceptions, [], `page errors: ${b.exceptions.join(' | ')}`)
console.log(
  'ok - New, Rename and Duplicate with a taken name number it, for instruments and patches; Save as names it in the bar and warns of a sound already there',
)
await b.close()
process.exit(0)
