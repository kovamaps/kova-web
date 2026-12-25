import { useEffect, useRef, useState, type KeyboardEvent, type PointerEvent } from 'react'
import { levelText } from '../lib/airportSigns'
import { Icon } from './Icon'

export interface FloorChoice {
  id: string
  /** What the button shows: "3", "B1", "G". */
  label: string
  /** What the floor is for, where the plan says: "Gates Level". */
  purpose?: string
}

const IDLE_CLOSE_MS = 5000
const SWIPE_PX = 14

/** The floor control, as in Apple Maps: one round button showing the floor you're on. Pressing it
 *  opens the building's floors, highest on top; choosing one closes it. A swipe up or down, or the
 *  arrow keys, steps a floor without opening it. */
export function IndoorFloorPicker({ floors, selected, building, buildingId, onPick }: {
  /** Lowest first. */
  floors: FloorChoice[]
  selected: string | undefined
  building: string
  buildingId: string
  onPick: (id: string) => void
}) {
  const [open, setOpen] = useState(false)
  /** Which way the label rolls: up a floor or down one. */
  const [direction, setDirection] = useState<'up' | 'down'>('up')
  const [touched, setTouched] = useState(0)
  const button = useRef<HTMLButtonElement>(null)
  const list = useRef<HTMLDivElement>(null)
  const swipe = useRef<{ x: number; y: number } | null>(null)
  const swiped = useRef(false)
  const refocus = useRef(false)
  const byKeyboard = useRef(false)
  const index = floors.findIndex((f) => f.id === selected)
  const current = floors[index]

  // An open list nobody uses closes again, unless it was opened from the keyboard or by a screen
  // reader (a click with no pointer behind it): reading takes as long as it takes.
  useEffect(() => {
    if (!open || byKeyboard.current) return
    const timer = setTimeout(() => { refocus.current = !!list.current?.contains(document.activeElement); setOpen(false) }, IDLE_CLOSE_MS)
    return () => clearTimeout(timer)
  }, [open, touched])
  // Another building's floors: not this list's. More floors of the same one join it.
  useEffect(() => setOpen(false), [buildingId])
  useEffect(() => {
    if (open) {
      const on = list.current?.querySelector<HTMLElement>('[aria-checked="true"]') ?? list.current?.querySelector<HTMLElement>('[role="radio"]')
      on?.scrollIntoView({ block: 'nearest' })
      on?.focus({ preventScroll: true })
    } else if (refocus.current) button.current?.focus({ preventScroll: true })
    refocus.current = false
  }, [open])

  const choose = (to: number) => {
    const next = floors[to]
    if (!next) return
    setDirection(to >= index ? 'up' : 'down')
    // The floor already showing counts too: it settles a tapped row still waiting for another.
    onPick(next.id)
  }
  const close = () => { refocus.current = true; setOpen(false) }

  const onSwipeEnd = (e: PointerEvent) => {
    const from = swipe.current
    swipe.current = null
    if (!from) return
    const dx = e.clientX - from.x, dy = e.clientY - from.y
    if (Math.abs(dy) < SWIPE_PX || Math.abs(dy) <= Math.abs(dx)) return
    swiped.current = true // the click that ends the swipe mustn't open the list too
    choose(index + (dy < 0 ? 1 : -1))
  }
  const stepKey = (e: KeyboardEvent) => (e.key === 'ArrowUp' ? 1 : e.key === 'ArrowDown' ? -1 : 0)

  if (!open) {
    return (
      <div className="floor-picker">
        <button
          ref={button} type="button" className="floor-button glass" aria-haspopup="true" aria-expanded={false}
          aria-label={`Floor ${current?.label ?? 'not chosen'}${current?.purpose ? `, ${current.purpose}` : ''}, ${building}. Show floors`}
          title={current?.purpose || undefined}
          onClick={(e) => { if (swiped.current) { swiped.current = false; return } byKeyboard.current = e.detail === 0; setOpen(true) }}
          onPointerDown={(e) => { swiped.current = false; swipe.current = { x: e.clientX, y: e.clientY }; e.currentTarget.setPointerCapture?.(e.pointerId) }}
          onPointerUp={onSwipeEnd} onPointerCancel={() => { swipe.current = null }}
          onKeyDown={(e) => { const step = stepKey(e); if (step) { e.preventDefault(); choose(index + step) } }}
        >
          <span key={current?.id} className={`floor-label roll-${direction}`}>{current?.label ?? '–'}</span>
        </button>
      </div>
    )
  }
  return (
    <div
      className="floor-picker expanded" onPointerDown={() => setTouched((n) => n + 1)}
      onKeyDown={(e) => {
        byKeyboard.current = true
        setTouched((n) => n + 1)
        const step = stepKey(e)
        if (e.key === 'Escape') { e.stopPropagation(); close() }
        else if (step) {
          e.preventDefault()
          choose(index + step)
          ;(list.current?.querySelectorAll<HTMLElement>('[role="radio"]')[floors.length - 1 - (index + step)])?.focus()
        }
      }}
    >
      <div className="floor-banner glass" role="status">
        <strong>{levelText(current?.label ?? '–')}{current?.purpose ? ` · ${current.purpose}` : ''}</strong>
        <span>{building}</span>
      </div>
      <button type="button" className="floor-close glass" onClick={close} aria-label="Close floors"><Icon name="close" size={18} /></button>
      <div ref={list} className="floor-list glass" role="radiogroup" aria-label={`Floor, ${building}`} onScroll={() => setTouched((n) => n + 1)}>
        {[...floors].reverse().map((f, i) => (
          <button
            key={f.id} type="button" role="radio" aria-checked={f.id === selected} tabIndex={f.id === selected || (index < 0 && i === 0) ? 0 : -1} className={f.id === selected ? 'on' : ''}
            title={f.purpose || undefined} aria-label={`Floor ${f.label}${f.purpose ? `, ${f.purpose}` : ''}`}
            onClick={() => { choose(floors.length - 1 - i); close() }}
          >
            {f.label}
          </button>
        ))}
      </div>
    </div>
  )
}
