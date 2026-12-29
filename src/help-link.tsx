import React, {
  createContext,
  useContext,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
} from 'react'
import { createPortal } from 'react-dom'
import { usePopupEscape } from './escape'
import { Icon } from './icons'
import { useDocFile } from './lang-switch'
import { type HelpTopic, helpAnchor, MANUAL_HELP } from './manual-help'
import { Dialog } from './modal'
import { MANUAL_FILE, MANUAL_PATH } from './use-hash-view'
import {
  CARD_FALLBACK,
  CARD_TEXT,
  type CardLang,
  manualExcerpt,
  manualHeading,
  manualLang,
} from './utils/manualExcerpt'
import { XButton } from './x-button'

// App's tab switch to the in-app tutorial; without it the link loads /manual itself
export const OpenManual = createContext<((section: string) => void) | null>(
  null,
)

// one read per language; a failed read is dropped so the next open tries again
const manualPages = new Map<string, Promise<string>>()
const readManual = (file: string) => {
  let page = manualPages.get(file)
  if (!page) {
    page = fetch(file).then((r) => {
      if (!r.ok) throw new Error(`${file}: ${r.status}`)
      return r.text()
    })
    manualPages.set(file, page)
    page.catch(() => manualPages.delete(file))
  }
  return page
}

const EDGE = 8
type Card = { lang: CardLang; title: string; excerpt: string }
// what the tutorial page says of the part, in its language; null when it cannot be read
const readCard = (html: string, id: string): Card | null => {
  const title = manualHeading(html, id)
  const excerpt = manualExcerpt(html, id)
  return title && excerpt ? { lang: manualLang(html), title, excerpt } : null
}
const GAP = 6

const HelpPopover = ({
  topic,
  anchor,
  opener,
  onClose,
}: {
  topic: HelpTopic
  anchor: string
  opener: HTMLElement
  onClose: () => void
}) => {
  const openManualAt = useContext(OpenManual)
  const manualFile = useDocFile(MANUAL_FILE)
  const [read, setRead] = useState<Card | null | undefined>()
  const card = useRef<HTMLDivElement>(null)
  const [at, setAt] = useState<{ left: number; top: number } | null>(null)
  usePopupEscape(onClose)
  useEffect(() => {
    let live = true
    readManual(manualFile).then(
      (html) => live && setRead(readCard(html, anchor.slice(1))),
      () => live && setRead(null),
    )
    return () => {
      live = false
    }
  }, [anchor, manualFile])
  useEffect(() => {
    // the icon's own press toggles it, from its click
    const out = (ev: Event) => {
      const t = ev.target as Node
      if (!card.current?.contains(t) && !opener.contains(t)) onClose()
    }
    document.addEventListener('pointerdown', out)
    return () => document.removeEventListener('pointerdown', out)
  }, [onClose, opener])
  // under the icon, clamped to the screen; above it when it would run off the bottom
  // biome-ignore lint/correctness/useExhaustiveDependencies: placed again when its text changes its height
  useLayoutEffect(() => {
    const place = () => {
      const c = card.current
      if (!c) return
      const r = opener.getBoundingClientRect()
      const left = Math.max(
        EDGE,
        Math.min(r.left - EDGE, innerWidth - c.offsetWidth - EDGE),
      )
      const below = r.bottom + GAP
      const above = r.top - GAP - c.offsetHeight
      const top =
        below + c.offsetHeight > innerHeight - EDGE && above >= EDGE
          ? above
          : below
      setAt({ left, top })
    }
    place()
    // it follows the icon: a phone's toolbar resizes the window as the page scrolls
    document.addEventListener('scroll', place, true)
    window.addEventListener('resize', place)
    return () => {
      document.removeEventListener('scroll', place, true)
      window.removeEventListener('resize', place)
    }
  }, [opener, read])
  const lang = read?.lang ?? CARD_FALLBACK
  const words = CARD_TEXT[lang]
  const title = read?.title ?? MANUAL_HELP[topic].name
  return createPortal(
    <Dialog
      backdrop={null}
      modal={false}
      className="help-pop"
      label={`${words.help}: ${title}`}
    >
      <div
        id={`help-${topic}`}
        ref={card}
        className="help-card"
        lang={lang}
        style={at ?? { opacity: 0, left: 0, top: 0 }}
      >
        {read === undefined ? (
          <p className="excerpt">…</p>
        ) : (
          <>
            <div className="title">
              {title}
              <XButton title={words.close} onClick={onClose} />
            </div>
            <p className="excerpt">{read?.excerpt ?? words.unreadable}</p>
            <a
              className="open-manual"
              href={MANUAL_PATH + anchor}
              onClick={(ev) => {
                onClose()
                if (!openManualAt || ev.ctrlKey || ev.metaKey || ev.shiftKey)
                  return
                ev.preventDefault()
                openManualAt(anchor)
              }}
            >
              {words.open}
            </a>
          </>
        )}
      </div>
    </Dialog>,
    document.body,
  )
}

export const HelpLink = ({ topic }: { topic: HelpTopic }) => {
  const anchor = helpAnchor(topic)
  const button = useRef<HTMLButtonElement>(null)
  const [open, setOpen] = useState(false)
  // a marker, so the browser check can tell an accepted gap from a forgotten link
  if (!anchor) return <span hidden data-help={topic} />
  return (
    <>
      <button
        ref={button}
        type="button"
        className="help"
        data-help={topic}
        aria-label={`Help: ${MANUAL_HELP[topic].name}`}
        aria-haspopup="dialog"
        aria-expanded={open}
        aria-controls={open ? `help-${topic}` : undefined}
        onClick={(ev) => {
          // inside a <summary> the click would also fold the panel
          ev.preventDefault()
          setOpen((o) => !o)
        }}
      >
        <Icon name="help" />
      </button>
      {open && button.current && (
        <HelpPopover
          topic={topic}
          anchor={anchor}
          opener={button.current}
          onClose={() => setOpen(false)}
        />
      )}
    </>
  )
}
