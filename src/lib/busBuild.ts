// Turns a city's bus routes from OpenStreetMap into public/buses/<city>.json. Used only by
// scripts/build-buses.ts; kept here so it is tested.
//
// Forty routes down one avenue would be forty lines on top of each other. Here each street with a bus
// on it is one line that knows which routes use it.
import { encodeLine, simplify } from './transitBuild'
import type { BusCity } from './busRoutes'

export interface BusRelation { geometry: GeoJSON.Geometry | null; properties: { ref?: string | null; network?: string | null; operator?: string | null; name?: string | null; service?: string | null; by_night?: string | null; bus?: string | null; state?: string | null } }

/** Coaches that leave town, school runs, hotel shuttles and the night's own routes: not what passes a
 *  stop by day. */
const NOT_LOCAL = /flixbus|greyhound|megabus|national express|eurolines|blablacar|ouibus|peter pan|trailways|bolt ?bus|sightseeing|hop[- ]on|school|rail ?replacement|\bsev\b|schienenersatz/i
function isLocal(p: BusRelation['properties']): boolean {
  if (/^(proposed|construction|abandoned|disused)$/.test(p.state ?? '') || p.by_night === 'only' || p.bus === 'school') return false
  if (/^(long_distance|night|school|tourism|international|high_speed|charter)$/.test(p.service ?? '')) return false
  return !NOT_LOCAL.test(`${p.network ?? ''} ${p.operator ?? ''} ${p.name ?? ''}`)
}

const text = (v: string | null | undefined) => v?.split(';')[0].trim() || ''

export function buildBuses(relations: BusRelation[], city: { id: string; lat: number; osmBase: string }): BusCity {
  const routes: BusCity['routes'] = [], byRoute = new Map<string, number>()
  /** Between two neighbouring points of a street: the routes there. */
  const pieces = new Map<string, Set<number>>()
  const key = (p: GeoJSON.Position) => `${p[0].toFixed(5)},${p[1].toFixed(5)}`
  for (const { geometry, properties: p } of relations) {
    const ref = text(p.ref)
    if (!ref || !geometry || !isLocal(p)) continue
    const lines = geometry.type === 'LineString' ? [geometry.coordinates] : geometry.type === 'MultiLineString' ? geometry.coordinates : []
    if (!lines.length) continue
    // Each direction and variant is a relation of its own; a rider knows one "M15".
    const id = `${ref}|${text(p.network) || text(p.operator)}`
    let route = byRoute.get(id)
    if (route === undefined) { byRoute.set(id, route = routes.length); routes.push(ref) }
    for (const line of lines) for (let i = 1; i < line.length; i++) {
      const a = key(line[i - 1]), b = key(line[i])
      if (a === b) continue
      const k = a < b ? `${a}|${b}` : `${b}|${a}`
      const on = pieces.get(k)
      if (on) on.add(route)
      else pieces.set(k, new Set([route]))
    }
  }

  // Joined again into streets, as far as the same routes run.
  const byPoint = new Map<string, { to: string; piece: string }[]>(), label = new Map<string, string>()
  for (const [k, on] of pieces) {
    const [a, b] = k.split('|')
    label.set(k, [...on].sort((x, y) => x - y).join())
    for (const [from, to] of [[a, b], [b, a]]) { const list = byPoint.get(from); if (list) list.push({ to, piece: k }); else byPoint.set(from, [{ to, piece: k }]) }
  }
  const used = new Set<string>()
  const walk = (from: string, same: string): string[] => {
    const out: string[] = []
    for (let at = from; ;) {
      const ways = byPoint.get(at)!.filter((w) => label.get(w.piece) === same)
      // Where a street forks, or ends, so does the line.
      if (ways.length > 2) return out
      const next = ways.find((w) => !used.has(w.piece))
      if (!next) return out
      used.add(next.piece)
      out.push(at = next.to)
    }
  }
  const kx = 111_320 * Math.cos((city.lat * Math.PI) / 180), ky = 111_320
  const lines: BusCity['lines'] = []
  for (const [k, same] of label) {
    if (used.has(k)) continue
    used.add(k)
    const [a, b] = k.split('|')
    const chain = [...walk(a, same).reverse(), a, b, ...walk(b, same)].map((p) => p.split(',').map(Number) as [number, number])
    lines.push([same.split(',').map(Number), encodeLine(simplify(chain.map(([x, y]): [number, number] => [x * kx, y * ky]), 5).map(([x, y]): [number, number] => [x / kx, y / ky]))])
  }
  // Busiest last, on top.
  lines.sort((x, y) => x[0].length - y[0].length || (x[1] < y[1] ? -1 : 1))
  return { id: city.id, osmBase: city.osmBase, routes, lines }
}
