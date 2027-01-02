// Library rows (patches and instruments): a long name shows whole, a hovered one keeps its colour,
// a click picks without loading, and the keyboard reaches all of it.
import assert from 'node:assert/strict'
import { TITLE } from '../src/section-actions.ts'
import { sleep, startBrowser, until } from './browser-harness.mjs'

const b = await startBrowser({
  port: Number(process.env.BROWSER_TEST_PORT) || 4619,
})
const { js, cdp } = b
const LONG = 'A much longer patch name here'
await cdp('Page.addScriptToEvaluateOnNewDocument', {
  source: `window.prompt = () => ${JSON.stringify(LONG)}; window.confirm = () => false`,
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

const ROW = (root) =>
  `[...document.querySelectorAll('${root} nav.instrument-entry')].find((n) => n.querySelector('a')?.textContent === ${JSON.stringify(LONG)})`
const unhover = async () => {
  await cdp('Input.dispatchMouseEvent', { type: 'mouseMoved', x: 1, y: 1 })
  await sleep(100)
}
// a real click: pointer there, pressed, released
const clickOn = async (el) => {
  const at = await js(
    `(() => { const e = ${el}; e.scrollIntoView({ block: 'center' }); const r = e.getBoundingClientRect(); return { x: r.left + 20, y: r.top + r.height / 2 } })()`,
  )
  await cdp('Input.dispatchMouseEvent', { type: 'mouseMoved', ...at })
  for (const type of ['mousePressed', 'mouseReleased'])
    await cdp('Input.dispatchMouseEvent', {
      type,
      ...at,
      button: 'left',
      clickCount: 1,
    })
  await sleep(100)
}

const LISTS = [
  ['patch library', TITLE.patchLibrary, '#patch-library', TITLE.createPatch],
  ['instrument library', TITLE.browse, '#browser', TITLE.copyLibraryEntry],
]
const failures = []
for (const [name, opener, root, create] of LISTS) {
  // off every button: a tooltip moves the title these lookups go by
  await unhover()
  await js(`document.querySelector('button[title="${opener}"]').click()`)
  await until(`the ${name}`, () =>
    js(`!!document.querySelector('${root}') || null`),
  )
  const other = `document.querySelector('${root} nav.instrument-entry:not(.current) > a')`
  await js(`document.querySelector('button[title="${create}"]').click()`)
  await until(`"${LONG}" in the ${name}`, () => js(`!!${ROW(root)} || null`))
  const on = (cls) =>
    js(
      `[...document.querySelectorAll('${root} nav.instrument-entry.${cls} > a')].map((a) => a.textContent)`,
    )
  assert.deepEqual(await on('picked'), [LONG], `${name}: the new one is picked`)
  const room = await js(
    `(() => { const a = ${ROW(root)}.querySelector('a'); return [a.scrollWidth, a.clientWidth] })()`,
  )
  if (room[0] > room[1])
    failures.push(`${name}: "${LONG}" cut (${room[0]} px in ${room[1]} px)`)
  const colour = () => js(`getComputedStyle(${other}).color`)
  const rest = await colour()
  const target = await js(`${other}.textContent`)
  const was = await on('current')
  await js(`window.__other = ${other}; null`)
  await cdp('Input.dispatchMouseEvent', {
    type: 'mouseMoved',
    ...(await js(
      `(() => { window.__other.scrollIntoView({ block: 'center' }); const r = window.__other.getBoundingClientRect(); return { x: r.left + 20, y: r.top + r.height / 2 } })()`,
    )),
  })
  await sleep(100)
  const over = await js(
    `(() => { const s = getComputedStyle(window.__other); return [s.color, s.backgroundColor] })()`,
  )
  if (over[0] !== rest || !over[1].endsWith(', 0)'))
    failures.push(`${name}: a hovered name turns ${over} (${rest} at rest)`)
  await clickOn('window.__other')
  assert.deepEqual(await on('picked'), [target], `${name}: a click picks`)
  assert.deepEqual(await on('current'), was, `${name}: and loads nothing`)
  assert.equal(
    await js(
      `document.querySelector('${root} .library-panel .item h3').textContent`,
    ),
    target,
    `${name}: the panel shows it`,
  )
  await unhover()
  await js(
    `document.querySelector('${root}').closest('[role=dialog]').querySelector('button[title="Close"]').click()`,
  )
  await until(`the ${name} closed`, () =>
    js(`!document.querySelector('${root}') || null`),
  )
}

// the keyboard: open on the current sound, arrows walk the rows, Space previews, Enter loads, no ring
{
  const press = async (key, code = key, windowsVirtualKeyCode = 0) => {
    for (const type of ['keyDown', 'keyUp'])
      await cdp('Input.dispatchKeyEvent', {
        type,
        key,
        code,
        windowsVirtualKeyCode,
        ...(type === 'keyDown' && key === 'Enter' ? { text: '\r' } : {}),
      })
    await sleep(60)
  }
  const at = () =>
    js(
      `(() => { const a = document.activeElement, r = a.getBoundingClientRect(); return { name: a.textContent, row: a.matches('.instrument-entry > a'), x: Math.round(r.left), y: Math.round(r.top), outline: getComputedStyle(a).outlineStyle } })()`,
    )
  await js(`document.querySelector('button[title="${TITLE.browse}"]').click()`)
  await until('the library', () =>
    js(`!!document.querySelector('#browser') || null`),
  )
  const full = await js(
    `(() => { const r = document.querySelector('#browser').getBoundingClientRect(); return r.width === innerWidth && r.height === innerHeight })()`,
  )
  assert.ok(full, 'the library fills the window')
  const first = await at()
  assert.ok(first.row, 'opening focuses a row')
  assert.ok(
    await js(`document.activeElement.closest('.current') !== null`),
    'the current one',
  )
  await js(`document.querySelector('#browser .instrument-entry > a').focus()`)
  const top = await at()
  await press('ArrowDown')
  const down = await at()
  assert.ok(
    down.row && down.x === top.x && down.y > top.y,
    '↓ keeps the column',
  )
  await press('ArrowRight')
  const right = await at()
  assert.ok(right.row && right.x > down.x, '→ goes to the next column')
  await press('ArrowLeft')
  assert.equal((await at()).name, down.name, '← comes back')
  await press('ArrowUp')
  assert.equal((await at()).name, top.name, '↑ comes back')
  // past the last column, the panel; ← from its left column returns to the picked row
  for (let i = 0; i < 9 && (await at()).row; i++) await press('ArrowRight')
  const inPanel = () =>
    js(
      `document.activeElement.closest('.library-panel .item') ? document.activeElement.getAttribute('aria-label') : null`,
    )
  const picked = await js(
    `document.querySelector('#browser .instrument-entry.picked > a').textContent`,
  )
  assert.equal(await inPanel(), 'load', '→ from the last column: the panel')
  await press('ArrowDown')
  assert.equal(await inPanel(), 'play', '↓ goes down its buttons')
  await press('ArrowRight')
  assert.equal(await inPanel(), 'rename', '→ to the one beside')
  await press('ArrowLeft')
  await press('ArrowLeft')
  assert.equal((await at()).name, picked, '← returns to the picked row')
  await js(`document.querySelector('#browser .instrument-entry > a').focus()`)
  await press('ArrowDown')
  assert.equal((await at()).outline, 'none', 'no focus ring')
  const playing = () =>
    js(
      `document.querySelector('#browser button.preview.playing')?.closest('section').querySelector('h3').textContent ?? null`,
    )
  await press(' ', 'Space', 32)
  await until('Space previews the row', async () =>
    (await playing()) === down.name ? true : null,
  )
  await press(' ', 'Space', 32)
  await until('Space stops it', async () =>
    (await playing()) === null ? true : null,
  )
  await press('Enter', 'Enter', 13)
  await until('Enter loads the row', () =>
    js(
      `document.querySelector('#browser .instrument-entry.current > a')?.textContent === ${JSON.stringify(down.name)} || null`,
    ),
  )
  // the piano plays the highlighted row; Z and X move it, and a key ends the note it started
  const piano = () =>
    js(
      `(() => { const p = document.querySelector('#browser .piano'); return { keys: p.querySelectorAll('.white, .black').length, down: [...p.querySelectorAll('.down')].map((k) => +k.dataset.note) } })()`,
    )
  const key = (type, k, code) =>
    cdp('Input.dispatchKeyEvent', { type, key: k, code }).then(() => sleep(60))
  assert.equal((await piano()).keys, 17, 'the keys from A to ;, no more')
  await key('keyDown', 'a', 'KeyA')
  assert.deepEqual((await piano()).down, [60], 'A is C4')
  await key('keyDown', 'x', 'KeyX')
  await key('keyDown', ';', 'Semicolon')
  assert.deepEqual((await piano()).down, [88], 'X is an octave up')
  await key('keyUp', 'a', 'KeyA')
  await key('keyUp', ';', 'Semicolon')
  assert.deepEqual((await piano()).down, [], 'each key ends its own note')
  await key('keyDown', 'z', 'KeyZ')
  const c4 = await js(
    `(() => { const r = document.querySelector('.piano [data-note="60"]').getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.bottom - 8 } })()`,
  )
  const mouse = (type) =>
    cdp('Input.dispatchMouseEvent', {
      type,
      ...c4,
      button: 'left',
      buttons: type === 'mousePressed' ? 1 : 0,
      clickCount: 1,
    }).then(() => sleep(60))
  await mouse('mousePressed')
  assert.deepEqual((await piano()).down, [60], 'a click plays its key')
  await mouse('mouseReleased')
  assert.deepEqual((await piano()).down, [], 'and lets it go')
  assert.equal((await at()).name, down.name, 'the row keeps the focus')
  await unhover()
  // Rename: the name becomes a field, no dialog; Escape puts it back, Enter keeps it
  await js(`window.prompt = () => { throw new Error('a dialog') }`)
  const RENAME = `document.querySelector('#browser .item button[aria-label="rename"]')`
  const field = () =>
    js(
      `(() => { const a = document.activeElement; return a.matches('.name-field input') ? [a.value, a.value.slice(a.selectionStart, a.selectionEnd)] : null })()`,
    )
  const shown = () =>
    js(`document.querySelector('#browser .item h3')?.textContent ?? null`)
  await js(`${RENAME}.click()`)
  const offered = await until('the name field', field)
  assert.equal(offered[0], offered[1], 'the whole name is selected')
  await cdp('Input.insertText', { text: 'Typed away' })
  await press('Escape', 'Escape', 27)
  assert.equal(await shown(), down.name, 'Escape keeps the name')
  assert.ok((await at()).row, 'the library still open, back on its row')
  await js(`${RENAME}.click()`)
  await until('the name field again', field)
  await js(`document.querySelector('#browser .instrument-entry > a').focus()`)
  assert.equal(
    await js(
      `[...document.querySelectorAll('#browser .instrument-entry > a')].filter((a) => a.textContent === ${JSON.stringify(offered[0])} && a.textContent !== ${JSON.stringify(down.name)}).length`,
    ),
    0,
    'left as it was, it makes no copy',
  )
  await js(
    `document.querySelector('#browser .instrument-entry > a[data-name=${JSON.stringify(down.name)}]').focus()`,
  )
  await js(`${RENAME}.click()`)
  await until('the name field once more', field)
  await cdp('Input.insertText', { text: 'Typed Here' })
  await press('Enter', 'Enter', 13)
  assert.equal(await shown(), 'Typed Here', 'Enter keeps it')
  assert.equal((await at()).name, 'Typed Here', 'on its row')
  // Tab goes round the tabs
  const tab = () =>
    js(`document.querySelector('#browser .browser-tabs a.active').dataset.tab`)
  for (const want of ['kits', 'instruments']) {
    await press('Tab', 'Tab', 9)
    assert.equal(await tab(), want, 'Tab changes tab')
  }
  assert.ok((await at()).row, 'back on a row')
  const corner = await js(
    `innerWidth - document.querySelector('#browser .x-button').getBoundingClientRect().right`,
  )
  assert.ok(corner < 30, `close is ${corner} px from the right edge`)
  await press('Escape', 'Escape', 27)
  await until('Escape closes the library', () =>
    js(`!document.querySelector('#browser') || null`),
  )
}

assert.deepEqual(failures, [], failures.join('\n'))
assert.deepEqual(b.exceptions, [], `page errors: ${b.exceptions.join(' | ')}`)
console.log(
  'ok - library rows: whole names, a click only picks, arrows reach the panel and come back',
)
await b.close()
process.exit(0)
