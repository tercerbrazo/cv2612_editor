import React from 'react'
import { useSnapshot } from 'valtio'
import { tabOwner, takeOver, USE_THIS_TAB } from './tab-owner'

const TAKE_OVER_TITLE =
  'Edit here: this tab loads what the other one saved, and the other one turns read-only'

const UseThisTab = ({ className }: { className: string }) => (
  <button
    type="button"
    className={className}
    title={TAKE_OVER_TITLE}
    onClick={takeOver}
  >
    {USE_THIS_TAB}
  </button>
)

export const TabNotice = () => {
  const tab = useSnapshot(tabOwner)
  if (tab.owns !== false) return null
  return (
    <div className="share-notice tab-notice" role="alert">
      <span>The editor is open in another tab. This one only shows it.</span>
      <UseThisTab className="notice-action" />
    </div>
  )
}

// a card's Add needs the editor: in a read-only tab it offers to take it over first
export const OwnerOnly = ({ children }: { children: React.ReactNode }) => {
  const tab = useSnapshot(tabOwner)
  return tab.owns === false ? <UseThisTab className="card-take" /> : children
}

// the editor and System views of a read-only tab: visible, not operable
export const useReadOnly = (): boolean => useSnapshot(tabOwner).owns !== true

// React 18 knows no `inert` prop; '' is how the attribute is set
export const inertIf = (on: boolean) =>
  (on ? { inert: '' } : {}) as React.HTMLAttributes<HTMLElement>
