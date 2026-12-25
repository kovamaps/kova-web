// Bus routes for the cities of the Transit layer: public/buses/, built by scripts/build-buses.ts from
// OpenStreetMap. A city's file is downloaded only once the map is close enough to draw it.
import { decodePolyline } from './polyline'

export interface BusCity {
  id: string
  osmBase: string
  /** What the bus says on its front. */
  routes: string[]
  /** A stretch of street, by the routes on it (their places in `routes`), Google-encoded. */
  lines: [routes: number[], path: string][]
}

const BASE = '/buses'
const RETRY_MS = 30_000
const cities = new Map<string, Promise<BusCity | null>>()

/** A city's routes; null when it has no file or the download failed (asked for again later). */
export function loadBuses(id: string): Promise<BusCity | null> {
  let city = cities.get(id)
  if (!city) cities.set(id, city = (async () => {
    const res = await fetch(`${BASE}/${id}.json`, { signal: AbortSignal.timeout(20_000) })
    if (!res.ok) throw new Error(String(res.status))
    const json = (await res.json()) as BusCity
    if (!Array.isArray(json?.lines) || !Array.isArray(json.routes)) throw new Error('not a city')
    return json
  })().catch(() => { setTimeout(() => cities.delete(id), RETRY_MS); return null }))
  return city
}

/** Numbers first and in order: "1, 2, 10, M15". */
const inOrder = (a: string, b: string) => a.localeCompare(b, 'en', { numeric: true })

/** "M1 · M2 · M3", and past four "M1 · M2 · M3 +5". */
export function busLabel(refs: string[]): string {
  const all = [...new Set(refs)].sort(inOrder)
  return all.length > 4 ? `${all.slice(0, 3).join(' · ')} +${all.length - 3}` : all.join(' · ')
}

export function busFeatures(c: BusCity): GeoJSON.Feature[] {
  return c.lines.map(([on, path]) => ({
    type: 'Feature', geometry: { type: 'LineString', coordinates: decodePolyline(path) },
    properties: { label: busLabel(on.map((i) => c.routes[i]).filter(Boolean)) },
  }))
}
