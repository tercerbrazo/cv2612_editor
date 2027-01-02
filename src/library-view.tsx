// What the Instrument and Patch libraries share: a list with one picked item, and the side panel
// that shows it and holds every action, the item's and the library's.
import React, { useEffect, useLayoutEffect, useRef } from 'react'
import { useSnapshot } from 'valtio'
import { usePopupEscape } from './escape'
import { libraryUi, type PickList } from './library-ui'
import { UserName } from './user-name'
import { type Category, categoryClass } from './utils/categories'
import { type Name, nameOf } from './utils/names'

// the picked item among the ones shown: the last one picked, else the one playing, else the first
export const usePicked = (
  list: PickList,
  ids: readonly string[],
  current?: string,
): string | undefined => {
  const last = useSnapshot(libraryUi).picked[list]
  const picked =
    last !== undefined && ids.includes(last)
      ? last
      : current !== undefined && ids.includes(current)
        ? current
        : ids[0]
  // the piano and Controller In read it from there
  useLayoutEffect(() => {
    if (picked !== undefined) libraryUi.picked[list] = picked
  }, [list, picked])
  return picked
}

// a library opens afresh on what is playing
export const ForgetPicks = () => {
  useEffect(
    () => () => {
      libraryUi.picked = {}
      libraryUi.renaming = false
    },
    [],
  )
  return null
}

type Item = { id: string; name: string; category?: Category | null }

// a click or an arrow picks; Enter loads; a double click loads and, through onOpen, closes
export const LibraryList = ({
  list,
  items,
  picked,
  current,
  edited = false,
  highlight,
  onLoad,
  onOpen = onLoad,
}: {
  list: PickList
  items: readonly Item[]
  picked?: string
  current?: string
  edited?: boolean // the current one, in its cell, has unsaved edits
  highlight?: string
  onLoad: (id: string) => void
  onOpen?: (id: string) => void
}) => {
  const box = useRef<HTMLDivElement>(null)
  const row = () => box.current?.querySelector<HTMLElement>('.picked > a')
  // biome-ignore lint/correctness/useExhaustiveDependencies: once, on opening: the arrows work at once
  useLayoutEffect(() => {
    row()?.focus()
  }, [])
  // biome-ignore lint/correctness/useExhaustiveDependencies: a pick made elsewhere (New, a shared link) comes into view
  useEffect(() => {
    row()?.scrollIntoView({ block: 'nearest' })
    // the keyboard goes along, never left on another row
    if (box.current?.contains(document.activeElement)) row()?.focus()
  }, [picked])
  // a rename over, its field gone: back to the row
  const { renaming } = useSnapshot(libraryUi)
  // biome-ignore lint/correctness/useExhaustiveDependencies: row reads the DOM of this render
  useEffect(() => {
    if (!renaming && document.activeElement === document.body) row()?.focus()
  }, [renaming])
  return (
    <div className="instruments-list" ref={box}>
      <div className="library-cols">
        {items.map(({ id, name, category }) => (
          <nav
            key={id}
            className={[
              'instrument-entry',
              id === picked && 'picked',
              id === current && 'current',
              id === current && edited && 'edited',
              id === highlight && 'shared',
            ]
              .filter(Boolean)
              .join(' ')}
          >
            {/* biome-ignore lint/a11y/useValidAnchor: link used as a button; its handler calls preventDefault */}
            <a
              href="#"
              data-name={name}
              aria-current={id === current || undefined}
              onFocus={() => {
                libraryUi.picked[list] = id
              }}
              onClick={(ev) => {
                ev.preventDefault()
                libraryUi.picked[list] = id
                // 0: Enter, or a screen reader's press
                if (ev.detail === 0) onLoad(id)
              }}
              onDoubleClick={() => onOpen(id)}
            >
              <UserName name={name} />
            </a>
            {category && (
              <span className={`note ${categoryClass(category)}`}>
                {category}
              </span>
            )}
          </nav>
        ))}
      </div>
    </div>
  )
}

// the name as a field: Enter keeps it, and so does leaving it changed; Escape puts it back
export const NameField = ({
  from,
  onName,
  onDone,
}: {
  from: string
  onName: (name: Name) => void
  onDone: () => void // named or not
}) => {
  const done = useRef(false)
  const end = (raw: string | null) => {
    if (done.current) return
    done.current = true
    const name = raw === null ? null : nameOf(raw)
    if (name) onName(name)
    onDone()
  }
  usePopupEscape(() => end(null))
  return (
    <form
      className="name-field"
      onSubmit={(ev) => {
        ev.preventDefault()
        end(ev.currentTarget.querySelector('input')?.value ?? null)
      }}
    >
      <input
        type="text"
        aria-label="name"
        defaultValue={from}
        ref={(el) => el?.select()}
        onBlur={(ev) => end(ev.target.value === from ? null : ev.target.value)}
      />
    </form>
  )
}

// the picked item: its name, which Rename turns into a field, over what is known and done about it
export const PickedItem = ({
  name,
  renameFrom = name,
  onRename,
  note,
  children,
}: {
  name: string
  renameFrom?: string
  onRename?: (name: Name) => void
  note?: string | false
  children: React.ReactNode
}) => {
  const { renaming } = useSnapshot(libraryUi)
  return (
    <section className="panel-section item">
      {renaming && onRename ? (
        <NameField
          from={renameFrom}
          onName={onRename}
          onDone={() => {
            libraryUi.renaming = false
          }}
        />
      ) : (
        <header>
          <h3>
            <UserName name={name} />
          </h3>
          {note && <span className="edited-note">{note}</span>}
        </header>
      )}
      {children}
    </section>
  )
}

export const PanelSection = ({
  title,
  className = '',
  children,
}: {
  title: string
  className?: string
  children: React.ReactNode
}) => (
  <section className={`panel-section ${className}`.trim()}>
    <h3>{title}</h3>
    {children}
  </section>
)
