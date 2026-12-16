// Save as… offers the first free name; a copy of a numbered copy continues the numbering.
import assert from 'node:assert/strict'
import { cleanName } from '../src/utils/askName.ts'
import { copyName, freeName } from '../src/utils/shareLink.ts'

assert.equal(freeName([], 'Bass'), 'Bass')
assert.equal(freeName(['Bass'], 'Bass'), 'Bass (2)')
assert.equal(freeName(['Bass', 'Bass (2)'], 'Bass'), 'Bass (3)')
assert.equal(copyName(['Bass'], 'Bass'), 'Bass (2)')
assert.equal(
  copyName(['Bass', 'Bass (2)'], 'Bass (2)'),
  'Bass (3)',
  'no "Bass (2) (2)"',
)
assert.equal(
  copyName(['Pad (live)'], 'Pad (live)'),
  'Pad (live) (2)',
  'only a numeric suffix is dropped',
)
// a name typed into the editor's prompts
assert.equal(cleanName('  Bass  '), 'Bass', 'padding is dropped')
assert.equal(cleanName('   '), null, 'a blank answer is no name')
assert.equal(cleanName(''), null, 'an empty answer is no name')
assert.equal(cleanName(null), null, 'a cancelled prompt is no name')
console.log(
  'ok - copy names: first free, numbering continues; typed names are trimmed, blanks refused',
)
