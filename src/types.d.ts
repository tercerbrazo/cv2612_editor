/// <reference types="vite-plugin-pwa/client" />
import type {
  ChannelParamEnum,
  OperatorParamEnum,
  SceneParamEnum,
  SettingParamEnum,
} from './enums'
import type { Name } from './utils/names'

declare global {
  type SceneId = 0 | 1 | 2 | 3
  type ChannelId = 0 | 1 | 2 | 3 | 4 | 5
  type OperatorId = 0 | 1 | 2 | 3
  type BindingId = 0 | 1 | 2 // x | y | z

  // no index or destructuring: selection[0] is not the edited cell when several are selected
  type CellSelection = Omit<
    ChannelRef[],
    number | 'at' | typeof Symbol.iterator
  >

  type ChannelRef = {
    sid: SceneId
    cid: ChannelId
  }

  type SettingParam = `${SettingParamEnum}`
  type RoutingParam = 'lr'
  type SceneParam = `${SceneParamEnum}`
  type ChannelParam = `${ChannelParamEnum}`
  type OperatorParam = `${OperatorParamEnum}`
  type Param =
    | SettingParam
    | RoutingParam
    | SceneParam
    | ChannelParam
    | OperatorParam

  type ParamMeta = {
    title: string
    min: number
    max: number
    bits: number
  }

  type Operator = Record<OperatorParam, number>

  type Instrument = Record<ChannelParam, number> & {
    operators: [Operator, Operator, Operator, Operator]
  }

  type Channel = Instrument & {
    origin: string
  }

  type LibraryEntry = {
    id: string
    name: Name
    system: boolean
    instrument: Instrument
  }

  type Library = Record<string, LibraryEntry>

  type Scene = {
    lfo: number
    channels: [Channel, Channel, Channel, Channel, Channel, Channel]
  }

  type Settings = Record<SettingParam, number> & {
    sequence: number[][]
  }

  type Bindings = number[] // an array of binding indexes

  type Routing = 0b00 | 0b01 | 0b10 | 0b11

  type Patch = {
    id: string
    name: Name
    scenes: [Scene, Scene, Scene, Scene]
    routing: [Routing, Routing, Routing, Routing, Routing, Routing]
  }

  type State = {
    // a way to migrate old persisted states
    version: number

    // actual module state
    settings: Settings
    bindings: [Bindings, Bindings, Bindings]
    patches: Record<string, Patch>

    // currently selected patch id
    pid: string

    // current scenes/channels selection; the edited cell is lastSelected's (utils/lastCell)
    selection: CellSelection
    browserOn: boolean
    browserType: import('./utils/categories').BrowserTab
    browserCategory: import('./utils/categories').CategoryFilter

    // mapping parameters?
    bindingId?: BindingId

    // instruments library
    library: Library

    // instrument bank written into the module: how many positions, and slot -> library id where it
    // differs from the shipped bank (kept past size, so growing the bank back restores them)
    bank: {
      size: number
      overrides: Record<number, string>
      name: string
      // the bank file it was loaded from; '' once edited
      file: string
    }
  }
}
