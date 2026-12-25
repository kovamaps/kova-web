import type { Map as MapboxMap } from 'mapbox-gl'
import { useEffect, useRef, useState } from 'react'

/** The compass, at the right edge over the floor button. It stays up while floors are offered, as
 *  Apple's does; otherwise it's there only while the map is turned. Pressing it faces north. */
export function MapCompass({ map, pinned }: { map: MapboxMap | null; pinned: boolean }) {
  const needle = useRef<SVGSVGElement>(null)
  const [turned, setTurned] = useState(false)
  const shown = pinned || turned
  useEffect(() => {
    if (!map) return
    const follow = () => {
      const bearing = map.getBearing()
      needle.current?.style.setProperty('transform', `rotate(${-bearing}deg)`)
      setTurned(Math.abs(bearing) > 0.5)
    }
    follow()
    map.on('rotate', follow)
    return () => { map.off('rotate', follow) }
  }, [map, shown])
  if (!shown) return null
  return (
    <button type="button" className="map-compass glass" aria-label="Face north" title="Face north" onClick={() => map?.easeTo({ bearing: 0, duration: 500 })}>
      <svg ref={needle} viewBox="0 0 44 44" width="44" height="44" aria-hidden="true">
        <circle cx="22" cy="22" r="18.5" fill="none" stroke="currentColor" strokeWidth="2.5" strokeDasharray="0.9 3.944" opacity="0.45" />
        <path d="M22 4.5 25.6 11h-7.2z" fill="#ff453a" />
        <text x="22" y="28.5" textAnchor="middle">N</text>
      </svg>
    </button>
  )
}
