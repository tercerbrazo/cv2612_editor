// An open library popup keeps keyboard focus: Tab never reaches the page behind it,
// where a focused patch <select> switches the patch (and drops the undo history) unseen.
import assert from 'node:assert/strict'
import { TITLE } from '../src/section-actions.ts'
import { sleep, startBrowser, until } from './browser-harness.mjs'

const b = await startBrowser({
  port: Number(process.env.BROWSER_TEST_PORT) || 4615,
})
const { js, cdp } = b
await cdp('Page.addScriptToEvaluateOnNewDocument', {
  source: 'window.confirm = () => false; window.prompt = (_, d) => d',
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

const tab = async (shift) => {
  for (const type of ['keyDown', 'keyUp'])
    await cdp('Input.dispatchKeyEvent', {
      type,
      key: 'Tab',
      code: 'Tab',
      windowsVirtualKeyCode: 9,
      modifiers: shift ? 8 : 0,
    })
}
const POPUPS = [
  ['instrument library', '#browser', TITLE.browse],
  ['patch library', '#patch-library', TITLE.patchLibrary],
]
const STEPS = 60
const failures = []
for (const [name, root, opener] of POPUPS) {
  // as a keyboard user opens it: focus on the button, then the press
  await js(
    `(() => { const b = document.querySelector('button[title="${opener}"]'); window.__opener = b; b.focus(); b.click() })()`,
  )
  await until(`the ${name}`, () =>
    js(`!!document.querySelector('${root}') || null`),
  )
  const dialog = `document.querySelector('${root}').closest('[role=dialog]')`
  assert.ok(await js(`!!${dialog}`), `the ${name} is a dialog`)
  if ((await js(`${dialog}.getAttribute('aria-modal')`)) !== 'true')
    failures.push(`${name}: not aria-modal`)
  if (
    !(await js(`!!document.querySelector('nav.view-tabs').closest('[inert]')`))
  )
    failures.push(`${name}: the view tabs behind it stay operable`)
  for (const shift of [false, true]) {
    await js(`${dialog}.querySelector('button').focus()`)
    const outside = []
    for (let i = 0; i < STEPS; i++) {
      await tab(shift)
      await sleep(10)
      const at = await js(
        `(() => { const a = document.activeElement; return ${dialog}.contains(a) ? null : a.outerHTML.slice(0, 80) })()`,
      )
      if (at) outside.push(at)
    }
    if (outside.length)
      failures.push(
        `${name}: ${outside.length} of ${STEPS} ${shift ? 'Shift+Tab' : 'Tab'} presses focus the page behind it, first ${outside[0]}`,
      )
  }
  await js(`${dialog}.querySelector('button[title="Close"]').click()`)
  await until(`the ${name} closed`, () =>
    js(`!document.querySelector('${root}') || null`),
  )
  const back = await js(
    `document.activeElement === window.__opener || document.activeElement?.outerHTML.slice(0, 80)`,
  )
  if (back !== true)
    failures.push(
      `${name}: focus does not return to its opener on close, it is on ${back}`,
    )
  if (await js(`!!document.querySelector('nav.view-tabs').closest('[inert]')`))
    failures.push(`${name}: the page stays inert after it closes`)
}
assert.deepEqual(failures, [], failures.join('\n'))
assert.deepEqual(b.exceptions, [], `page errors: ${b.exceptions.join(' | ')}`)
console.log(
  `ok - Tab and Shift+Tab stay inside both library popups (${STEPS} presses each)`,
)
await b.close()
process.exit(0)
