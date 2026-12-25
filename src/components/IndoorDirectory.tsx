import { memo, useDeferredValue, useEffect, useMemo, useRef, useState } from 'react'
import { categoriesIn, directoryGroups, subtitleOf, terminalsIn, type DirectoryItem } from '../lib/airportDirectory'
import { DIRECTORY_COLOR, DIRECTORY_ICON, DIRECTORY_TITLES, type DirectoryCategory } from '../lib/mapboxIndoor'
import { Icon } from './Icon'

/** Under this many rows a list is short enough to read without narrowing it. */
const FILTER_THRESHOLD = 12

/** A venue's directory: its places by kind, searchable, each with its floor. At an airport it
 *  covers every terminal, the one on screen first. */
export const IndoorDirectory = memo(function IndoorDirectory({ title, short, line, items, currentTerminal, footer, loading, left, onPick, onClose }: {
  title: string
  short: string
  /** What's on screen now: "Terminal 4 · Level 3 · Gates Level". */
  line?: string
  items: DirectoryItem[]
  currentTerminal?: string | null
  footer: string
  loading?: boolean
  left: number
  onPick: (item: DirectoryItem) => void
  onClose: () => void
}) {
  const [query, setQuery] = useState('')
  const [wantedCategory, setCategory] = useState<DirectoryCategory | null>(null)
  const [wantedTerminal, setTerminal] = useState<string | null>(null)
  const panel = useRef<HTMLElement>(null)
  const list = useRef<HTMLDivElement>(null)
  // Typing stays quick: a long list catches up a moment later.
  const typed = useDeferredValue(query)

  const terminals = useMemo(() => terminalsIn(items), [items])
  // A terminal or kind that is no longer listed doesn't leave the list empty.
  const terminal = wantedTerminal && terminals.includes(wantedTerminal) ? wantedTerminal : null
  const categories = useMemo(() => categoriesIn(items, terminal), [items, terminal])
  const category = wantedCategory && categories.includes(wantedCategory) ? wantedCategory : null
  const groups = useMemo(() => directoryGroups(items, { query: typed, category, terminal, current: currentTerminal }), [items, typed, category, terminal, currentTerminal])
  const count = groups.reduce((n, g) => n + g.items.length, 0)

  useEffect(() => { panel.current?.focus({ preventScroll: true }) }, [])
  useEffect(() => { list.current?.scrollTo({ top: 0 }) }, [typed, category, terminal])

  return (
    <section
      ref={panel} className={'indoor-directory' + (items.length > FILTER_THRESHOLD || loading ? ' long' : '')} style={{ left, maxWidth: `calc(100vw - ${left + 8}px)` }} aria-label={`${title} directory`} tabIndex={-1}
      onKeyDown={(e) => {
        if (e.key !== 'Escape') return
        e.stopPropagation()
        onClose()
      }}
    >
      <header>
        <div>
          <h2>{title}</h2>
          {line && <p>{line}</p>}
        </div>
        <button className="icon-btn" onClick={onClose} aria-label="Close directory"><Icon name="close" /></button>
      </header>
      <div className="indoor-search">
        <input type="search" value={query} onChange={(e) => setQuery(e.target.value)} placeholder={`Search ${short}`} aria-label={`Search ${short}`} />
        {terminals.length > 1 && (
          <select className={terminal ? 'on' : ''} value={terminal ?? ''} onChange={(e) => setTerminal(e.target.value || null)} aria-label="Terminal">
            <option value="">All terminals</option>
            {terminals.map((t) => <option key={t} value={t}>{t}</option>)}
          </select>
        )}
      </div>
      {categories.length > 1 && items.length > FILTER_THRESHOLD && (
        <div className="indoor-kinds" role="group" aria-label="Kinds of place">
          {categories.map((c) => (
            <button key={c} type="button" aria-pressed={c === category} className={c === category ? 'on' : ''} onClick={() => setCategory(c === category ? null : c)}>
              <Icon name={DIRECTORY_ICON[c]} size={16} /> {DIRECTORY_TITLES[c]}
            </button>
          ))}
        </div>
      )}
      <p className="sr-only" role="status">{loading && !items.length ? 'Loading places' : `${count} ${count === 1 ? 'place' : 'places'}`}</p>
      <div className="indoor-directory-list" ref={list}>
        {groups.length === 0 && <p className="empty">{items.length ? 'Nothing matches.' : loading ? 'Loading places…' : 'No places are mapped on screen yet. Zoom in or move over a terminal.'}</p>}
        {groups.map((g) => (
          <div key={g.category}>
            <h3>{DIRECTORY_TITLES[g.category]}</h3>
            <ul>
              {g.items.map((i) => {
                const subtitle = subtitleOf(i, terminals.length > 1 && !terminal)
                return (
                  <li key={i.key}>
                    <button onClick={() => onPick(i)}>
                      <span className={'dot' + (i.category === 'gates' ? ' dark-icon' : '')} style={{ background: DIRECTORY_COLOR[g.category] }}><Icon name={DIRECTORY_ICON[g.category]} size={16} /></span>
                      <span className="name"><span>{i.name}</span>{subtitle && <small>{subtitle}</small>}</span>
                      <span className="floor">{i.floorLabel}</span>
                    </button>
                  </li>
                )
              })}
            </ul>
          </div>
        ))}
      </div>
      <footer>{footer}</footer>
    </section>
  )
})
