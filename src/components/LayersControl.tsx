import { useEffect, useRef, useState } from 'react'
import type { BaseMap } from './MapView'
import { Icon } from './Icon'

interface Props {
  version: string
  transitAvailable: boolean
  transit: boolean
  onTransit: (v: boolean) => void
  speedLimitsAvailable: boolean
  trafficAvailable: boolean
  speedLimits: boolean
  onSpeedLimits: (enabled: boolean) => void
  base: BaseMap
  traffic: boolean
  reports: boolean
  signedIn: boolean
  reportsAvailable: boolean
  onBase: (b: BaseMap) => void
  onTraffic: (v: boolean) => void
  onReports: (v: boolean) => void
}

/** The Layers button and its panel: base map on top, detail switches below. */
export function LayersControl(p: Props) {
  const [open, setOpen] = useState(false)
  const root = useRef<HTMLDivElement>(null)
  const button = useRef<HTMLButtonElement>(null)
  // Close after a short grace period so the pointer can cross the gap between the button and the panel.
  const closeTimer = useRef<number | null>(null)
  // A press that follows its own hover must not close what the hover just opened.
  const hoveredAt = useRef(0)
  const cancelClose = () => { if (closeTimer.current) window.clearTimeout(closeTimer.current); closeTimer.current = null }
  const enter = () => { cancelClose(); if (!open) hoveredAt.current = Date.now(); setOpen(true) }
  const leave = () => { cancelClose(); closeTimer.current = window.setTimeout(() => setOpen(false), 300) }
  useEffect(() => cancelClose, [])
  useEffect(() => {
    if (!open) return
    const outside = (e: PointerEvent) => { if (!root.current?.contains(e.target as Node)) setOpen(false) }
    const escape = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return
      e.stopPropagation() // only this panel, not the place or results behind it
      if (root.current?.contains(document.activeElement)) button.current?.focus()
      setOpen(false)
    }
    window.addEventListener('pointerdown', outside)
    window.addEventListener('keydown', escape, true)
    return () => { window.removeEventListener('pointerdown', outside); window.removeEventListener('keydown', escape, true) }
  }, [open])

  const toggles = [
    p.trafficAvailable && { label: 'Traffic', icon: 'traffic', on: p.traffic, set: p.onTraffic },
    p.transitAvailable && { label: 'Transit', icon: 'directions_transit', on: p.transit, set: p.onTransit, title: "Rail lines, stations and bus stops from Kova's transit data (Florida today)" },
    p.speedLimitsAvailable && { label: 'Posted limits', icon: 'speed', on: p.speedLimits, set: p.onSpeedLimits, title: 'Published road limits where available. Zoom in to see them.' },
    p.reportsAvailable && { label: 'Reports', icon: 'warning', on: p.reports && p.signedIn, set: p.onReports, disabled: !p.signedIn, title: p.signedIn ? '' : 'Sign in to see drivers’ reports' },
  ].filter((t) => !!t) as { label: string; icon: string; on: boolean; set: (v: boolean) => void; title?: string; disabled?: boolean }[]

  return (
    <div className="layers" ref={root} onPointerEnter={(e) => e.pointerType === 'mouse' && enter()} onPointerLeave={(e) => e.pointerType === 'mouse' && leave()}>
      <button ref={button} className="layers-button" aria-expanded={open} aria-label="Layers: show map layers" onClick={() => setOpen((v) => !v || Date.now() - hoveredAt.current < 500)}>
        <Icon name="layers" size={20} />Layers
      </button>
      {open && (
        <div className="layers-panel" role="group" aria-label="Map layers">
          <div className="layers-base">
            {(['default', 'satellite'] as BaseMap[]).map((b) => (
              <button key={b} aria-pressed={p.base === b} className={p.base === b ? 'on' : ''} onClick={() => p.onBase(b)}>
                <img src={`/layer-${b}.webp`} alt="" />{b === 'default' ? 'Map' : 'Satellite'}
              </button>
            ))}
          </div>
          <div className="layers-list">
            {toggles.map((t) => (
              <button key={t.label} aria-pressed={t.on} className={t.on ? 'on' : ''} disabled={t.disabled} title={t.title} onClick={() => t.set(!t.on)}>
                <Icon name={t.icon} size={20} /><span>{t.label}</span><i className="switch" aria-hidden="true" />
              </button>
            ))}
          </div>
          <p className="layers-version">Kova Maps for web {p.version}</p>
        </div>
      )}
    </div>
  )
}
