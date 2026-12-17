import { bankPositions, DEFAULT_BANK_IDS, loadBankFile, state } from './context'
import { isShippedBank } from './flasher/bank'
import { say } from './share-notice'
import { askName } from './utils/askName'
import { encodeBankFile, readBankFile } from './utils/bankFile'
import { downloadBlob, fileName } from './utils/download'
import { localDate } from './utils/localDate'
import { pickTextFile } from './utils/pickFile'

export const saveBank = () => {
  const name = askName('Bank name:', state.bank.name || 'My bank')
  if (!name) return
  const file = encodeBankFile(name, bankPositions())
  state.bank.name = file.name
  downloadBlob(
    new Blob([JSON.stringify(file, null, 1)], { type: 'application/json' }),
    `${fileName(file.name, 'bank')} ${localDate(new Date())}.json`,
  )
}

export const loadBank = () =>
  pickTextFile('.json', (text, from) => {
    const read = readBankFile(text)
    if (!read.ok) {
      say(`${from}: ${read.reason} Your bank is unchanged.`, true)
      return
    }
    if (
      !isShippedBank(state.bank, DEFAULT_BANK_IDS) &&
      !window.confirm(
        `Replace your instrument bank with "${read.file.name}" (${from})?`,
      )
    )
      return
    const { added } = loadBankFile(read.file, from)
    const n = read.file.positions.length
    say(
      [
        `Loaded bank ${read.file.name}: ${n} position${n === 1 ? '' : 's'}`,
        added.length && `added to your library: ${added.join(', ')}`,
      ]
        .filter(Boolean)
        .join('; '),
    )
  })
