// Library rows (patches and instruments): a name that fits its cell shows whole, the row actions
// overlay its end only on hover or keyboard focus, and the hover tint is the current row's.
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
// the name's full text width, the room it has, and the actions' state
const measure = (root) =>
  js(`(() => {
    const row = ${ROW(root)}, a = row.querySelector('a'), acts = row.querySelector('.row-actions')
    const r = row.getBoundingClientRect(), ar = acts.getBoundingClientRect(), nr = a.getBoundingClientRect()
    return {
      clipped: a.scrollWidth > a.clientWidth,
      text: a.scrollWidth, room: a.clientWidth,
      actionsW: ar.width,
      shown: getComputedStyle(acts).visibility === 'visible',
      inRow: ar.left >= r.left - 1 && ar.right <= r.right + 1,
      overName: ar.left < nr.right,
      rowBg: getComputedStyle(row).backgroundColor,
      nameBg: getComputedStyle(a).backgroundColor,
      // alpha 0: no fill of its own
      nameClear: getComputedStyle(a).backgroundColor.endsWith(', 0)'),
    }
  })()`)
const currentBg = (root) =>
  js(
    `getComputedStyle(document.querySelector('${root} nav.instrument-entry.current')).backgroundColor`,
  )
const hover = async (root) => {
  const { x, y } = await js(
    `(() => { const r = ${ROW(root)}.querySelector('a').getBoundingClientRect(); return { x: r.left + 5, y: r.top + r.height / 2 } })()`,
  )
  await cdp('Input.dispatchMouseEvent', { type: 'mouseMoved', x, y })
  await sleep(100)
}
const unhover = async () => {
  await cdp('Input.dispatchMouseEvent', { type: 'mouseMoved', x: 1, y: 1 })
  await sleep(100)
}

const LISTS = [
  ['patch library', TITLE.patchLibrary, '#patch-library', TITLE.createPatch],
  ['instrument library', TITLE.browse, '#browser', TITLE.createInstrument],
]
const failures = []
for (const [name, opener, root, create] of LISTS) {
  // off every button: a tooltip moves the title these lookups go by
  await unhover()
  await js(`document.querySelector('button[title="${opener}"]').click()`)
  await until(`the ${name}`, () =>
    js(`!!document.querySelector('${root}') || null`),
  )
  await js(`document.querySelector('button[title="${create}"]').click()`)
  await until(`"${LONG}" in the ${name}`, () => js(`!!${ROW(root)} || null`))
  await js(`${ROW(root)}.scrollIntoView({ block: 'center' })`)
  await unhover()
  await js('document.activeElement?.blur()')
  const rest = await measure(root)
  if (rest.clipped)
    failures.push(
      `${name}: "${LONG}" cut at rest (${rest.text} px in ${rest.room} px)`,
    )
  if (rest.shown) failures.push(`${name}: row actions shown at rest`)
  await hover(root)
  const over = await measure(root)
  // the fixture bites: reserving the actions' width would have cut this name
  assert.ok(
    rest.text > rest.room - over.actionsW,
    `fixture: "${LONG}" (${rest.text} px) must not fit beside the actions (${rest.room} - ${over.actionsW} px)`,
  )
  if (!over.shown) failures.push(`${name}: row actions hidden on hover`)
  if (!over.inRow || !over.overName)
    failures.push(`${name}: row actions not overlaid on the name's end`)
  if (!over.nameClear)
    failures.push(
      `${name}: the hovered name gets its own background ${over.nameBg}`,
    )
  // another row, not the current one: hovered, it takes the current row's tint
  const current = await currentBg(root)
  const other = await js(
    `(() => { const n = [...document.querySelectorAll('${root} nav.instrument-entry')].find((n) => !n.classList.contains('current')); n.scrollIntoView({ block: 'center' }); const r = n.querySelector('a').getBoundingClientRect(); window.__other = n; return { x: r.left + 4, y: r.top + r.height / 2 } })()`,
  )
  await cdp('Input.dispatchMouseEvent', { type: 'mouseMoved', ...other })
  await sleep(100)
  const otherBg = await js('getComputedStyle(window.__other).backgroundColor')
  if (otherBg !== current)
    failures.push(
      `${name}: hover tint ${otherBg}, the current row's is ${current}`,
    )
  await unhover()
  await js(`${ROW(root)}.querySelector('a').focus()`)
  if (!(await measure(root)).shown)
    failures.push(`${name}: row actions hidden with keyboard focus on the row`)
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
  await press('ArrowUp')
  assert.equal(
    await js(`document.activeElement.matches('.library-tools select')`),
    true,
    '↑ from the top row reaches the tools',
  )
  await js(`document.querySelector('#browser .instrument-entry > a').focus()`)
  await press('ArrowDown')
  assert.equal((await at()).outline, 'none', 'no focus ring')
  const playing = () =>
    js(
      `document.querySelector('#browser button.preview.playing')?.closest('nav').querySelector('a').textContent ?? null`,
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
      `(() => { const p = document.querySelector('#browser .piano'); return { name: p.querySelector('.piano-name').textContent, down: [...p.querySelectorAll('.down')].map((k) => +k.dataset.note) } })()`,
    )
  const key = (type, k, code) =>
    cdp('Input.dispatchKeyEvent', { type, key: k, code }).then(() => sleep(60))
  assert.equal((await piano()).name, down.name, 'the piano names the row')
  await key('keyDown', 'a', 'KeyA')
  assert.deepEqual((await piano()).down, [60], 'A is C4')
  await key('keyDown', 'x', 'KeyX')
  await key('keyDown', ';', 'Semicolon')
  assert.deepEqual((await piano()).down, [60, 88], 'X is an octave up')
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
  // Tab goes round the tabs
  const tab = () =>
    js(`document.querySelector('#browser .browser-tabs a.active').dataset.tab`)
  for (const want of ['kits', 'patch', 'instruments']) {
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

// a touch screen cannot hover: the actions stay shown, beside the name rather than over it
await cdp('Emulation.setTouchEmulationEnabled', { enabled: true })
// the page before the reload must not answer for the one after it
await js('window.__beforeReload = true')
await cdp('Page.reload')
// by its label: a tooltip moves the title away while the pointer rests on it
const PATCH_LIBRARY = `document.querySelector('button[aria-label="patch library"]')`
await until(
  'the editor on a touch screen',
  () =>
    js(
      `(!window.__beforeReload && matchMedia('(pointer: coarse)').matches && !!${PATCH_LIBRARY}) || null`,
    ),
  30000,
)
await js(`${PATCH_LIBRARY}.click()`)
await until('the patch library on a touch screen', () =>
  js(`!!${ROW('#patch-library')} || null`),
)
const touch = await measure('#patch-library')
if (!touch.shown) failures.push('touch: row actions hidden')
if (touch.overName) failures.push('touch: row actions cover the name')

assert.deepEqual(failures, [], failures.join('\n'))
assert.deepEqual(b.exceptions, [], `page errors: ${b.exceptions.join(' | ')}`)
console.log(
  'ok - library rows: whole names at rest, actions overlaid on hover and focus, the current tint on hover',
)
await b.close()
process.exit(0)
