import { proxy } from 'valtio'
import { ON_MODULE_KEY, OnModule, parseOnModule } from './onModule'

export const onModule = proxy(
  parseOnModule(localStorage.getItem(ON_MODULE_KEY)),
)

export function saveOnModule(record: OnModule) {
  localStorage.setItem(ON_MODULE_KEY, JSON.stringify(record))
  onModule.record = record
  onModule.problem = null
}
