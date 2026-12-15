import { proxy } from 'valtio'
import { readItem, STORAGE_KEY, writeItem } from '../utils/storage'
import { type OnModule, parseOnModule } from './onModule'

export const onModule = proxy(parseOnModule(readItem(STORAGE_KEY.onModule)))

export function saveOnModule(record: OnModule) {
  writeItem(STORAGE_KEY.onModule, JSON.stringify(record))
  onModule.record = record
  onModule.problem = null
}
