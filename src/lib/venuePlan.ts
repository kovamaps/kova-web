// A station's, mall's or stadium's floor plan, made from the OpenStreetMap elements around it. A cell
// holds everything mapped in a block, so a plan is cut to its venue (Penn Station's floors aren't the
// office tower's 34th), and its floors are tidied into ones a person would press.
import { floorNames, inside, levelLabel } from './indoor'
import { metresBetween } from './mapboxIndoor'
import type { Venue } from './venues'

export interface VenuePlan {
  features: GeoJSON.Feature[]
  /** Highest first. */
  levels: number[]
  nameOf: (level: number) => string
}
export const NO_PLAN: VenuePlan = { features: [], levels: [], nameOf: levelLabel }

type Props = { kind?: string; name?: string; levels?: number[]; signs?: Record<number, string>; point?: boolean; badge?: string }
const props = (f: GeoJSON.Feature) => (f.properties ?? {}) as Props

/** Any corner of a shape, or the point itself. */
function cornerOf(f: GeoJSON.Feature): { latitude: number; longitude: number } | null {
  let c: unknown = f.geometry.type === 'GeometryCollection' ? null : f.geometry.coordinates
  while (Array.isArray(c) && Array.isArray(c[0])) c = c[0]
  return Array.isArray(c) ? { latitude: c[1] as number, longitude: c[0] as number } : null
}

const isLong = (f: GeoJSON.Feature) => props(f).kind === 'platform' || props(f).kind === 'track'
function cornersOf(f: GeoJSON.Feature): { latitude: number; longitude: number }[] {
  const at = f.geometry.type === 'Polygon' ? f.geometry.coordinates[0] : f.geometry.type === 'LineString' ? f.geometry.coordinates : f.geometry.type === 'Point' ? [f.geometry.coordinates] : []
  return at.map(([longitude, latitude]) => ({ latitude, longitude }))
}

/** Half floors (a ramp, a landing on -0.5) join the floor nearest the street; one with a sign of its
 *  own ("3A" on 3.5) stays a floor. */
const settle = (level: number, signed: Set<number>) => {
  if (Number.isInteger(level) || signed.has(level)) return level
  const down = Math.trunc(level), rest = Math.abs(level - down)
  return (rest > 0.5 ? down + Math.sign(level) : down) + 0
}

/** Metres from a point to a ring, 0 inside it. */
export function metresTo(lat: number, lon: number, ring: GeoJSON.Position[]): number {
  if (inside({ lat, lon }, ring.map(([x, y]) => ({ lon: x, lat: y })))) return 0
  const kx = 111_320 * Math.cos((lat * Math.PI) / 180), ky = 111_320
  let best = Infinity
  for (let i = 1; i < ring.length; i++) {
    const ax = (ring[i - 1][0] - lon) * kx, ay = (ring[i - 1][1] - lat) * ky, dx = (ring[i][0] - lon) * kx - ax, dy = (ring[i][1] - lat) * ky - ay
    const t = Math.max(0, Math.min(1, -(ax * dx + ay * dy) / (dx * dx + dy * dy || 1)))
    best = Math.min(best, Math.hypot(ax + t * dx, ay + t * dy))
  }
  return best
}

/** How far outside the walls a place may be marked and still be in the building. */
const WALL_M = 30
/** Without the shops across the street, where the building's outline is mapped. */
function indoors(features: GeoJSON.Feature[]): GeoJSON.Feature[] {
  const rings = features.flatMap((f) => (f.geometry.type === 'Polygon' && props(f).kind !== 'gate' ? [{ ring: f.geometry.coordinates[0], walls: props(f).kind === 'footprint' }] : []))
  if (!rings.some((r) => r.walls)) return features
  return features.filter((f) => {
    if (f.geometry.type !== 'Point' || (props(f) as { label?: boolean }).label) return true
    const [lon, lat] = f.geometry.coordinates
    return rings.some((r) => metresTo(lat, lon, r.ring) <= (r.walls ? WALL_M : 0))
  })
}

/** Fewer things than this on a floor and it's a stray tag, or an office upstairs. */
const FLOOR_MIN = 3

/** `others` are the venues around: what is inside a smaller one is that one's (Moynihan Train Hall,
 *  beside Penn Station). */
export function planOf(all: GeoJSON.Feature[], venue: Venue | null, others: Venue[] = []): VenuePlan {
  const smaller = venue ? others.filter((o) => o.radius < venue.radius && metresBetween(o, venue) < o.radius + venue.radius) : []
  const cut = venue ? all.filter((f) => {
    // A platform runs a block or two, under the hall next door as well: it is each one's.
    if (isLong(f)) return cornersOf(f).some((c) => metresBetween(c, venue) <= venue.radius)
    const c = cornerOf(f)
    return !!c && metresBetween(c, venue) <= venue.radius * 1.15 && (props(f).kind === 'footprint' || !smaller.some((o) => metresBetween(c, o) <= o.radius))
  }) : all
  if (!cut.length) return NO_PLAN
  // The outlines are stations'; a mall next to one isn't in it.
  const near = venue?.kind === 'station' ? indoors(cut) : cut
  // "0.5" or "1" on a half floor is a mapper's number, not a sign.
  const signed = new Set(near.flatMap((f) => Object.entries(props(f).signs ?? {}).filter(([, sign]) => /\p{L}/u.test(sign)).map(([l]) => Number(l))))
  const counts = new Map<number, number>()
  const features = near.map((f) => {
    const raw = props(f).levels ?? []
    const levels = [...new Set(raw.map((l) => settle(l, signed)))]
    // A shape's label is the same thing again, and a lift through forty floors says nothing of them.
    if (!(props(f) as { label?: boolean }).label && props(f).kind !== 'track' && raw.length <= 6) for (const l of levels) counts.set(l, (counts.get(l) ?? 0) + 1)
    return raw.length ? { ...f, properties: { ...f.properties, levels } } : f
  })
  const enough = [...counts].filter(([, n]) => n >= FLOOR_MIN).map(([l]) => l)
  const levels = (enough.length ? enough : [...counts.keys()]).sort((a, b) => b - a)
  // A floor between two that count is a floor.
  for (const l of counts.keys()) if (!levels.includes(l) && l < levels[0] && l > levels[levels.length - 1]) levels.push(l)
  levels.sort((a, b) => b - a)
  const signs = floorNames(features.map((f) => props(f).signs ?? {}), levels)
  // "EG" beside "B1", or "2F" beside "3", reads as two buildings: such signs are used when every floor has one.
  const names = signs.size < levels.length && [...signs.values()].some((s) => !/^(?:[A-Z]?\d+[A-EG-Z]?|[A-Z])$/.test(s)) ? new Map<number, string>() : signs
  return { features, levels, nameOf: (l) => names.get(l) ?? levelLabel(l) }
}

/** What's drawn on one floor. The building's own outline is on all of them. */
export const onLevel = (plan: VenuePlan, level: number): GeoJSON.Feature[] => plan.features.filter((f) => {
  const { levels = [], kind } = props(f)
  return levels.length ? levels.includes(level) : kind === 'footprint' || !plan.levels.length
})

/** A garage, by its badge or its name: "Parking P2", "Parkhaus", "Garage". */
const isCarPark = (p: Props) => p.badge === 'parking' || /^(?:car ?park|parking|garage|parkhaus|tiefgarage|parkeer|estacionamento|estacionamiento|aparcamiento|parcheggio)(?![a-z])/i.test(p.name ?? '')

/** Whether a floor is mapped well enough to stand in for the base map there: rooms, or places by the
 *  dozen, or a station's platforms. Three shops tagged with a level aren't a plan, nor is a car park. */
export function isPlan(features: GeoJSON.Feature[]): boolean {
  let rooms = 0, places = 0, platforms = 0
  for (const f of features) {
    const p = props(f)
    if (isCarPark(p)) continue
    if (p.point) places += p.name && p.kind !== 'entrance' ? 1 : 0
    else if (f.geometry.type === 'Polygon' && p.kind !== 'footprint') { rooms++; if (p.kind === 'platform') platforms++ }
  }
  return rooms >= 15 || places >= 12 || platforms >= 4
}

/** Shops and places to eat, each once: a shop drawn as a shape has a label too. */
const SHOPPING = new Set(['shop', 'books', 'food', 'coffee', 'bar'])
const shopsOn = (features: GeoJSON.Feature[]) => features.filter((f) => props(f).point && SHOPPING.has(props(f).badge ?? '')).length
/** A mall's floor with fewer than this share of its busiest floor's shops is a way in, not where it is. */
const MAIN_SHARE = 0.25

/** The floor a venue opens on: the street's, or the one nearest to it that is mapped as a plan (the
 *  Oculus's shops are all below ground). A mall opens among its shops, never on a car park or a street
 *  floor with a few of them (Les 4 Temps in Paris). */
export function openingLevel(plan: VenuePlan, kind?: Venue['kind']): number {
  const nearest = [...plan.levels].sort((a, b) => Math.abs(a) - Math.abs(b) || b - a)
  const plans = nearest.filter((l) => isPlan(onLevel(plan, l)))
  if (kind === 'mall') {
    const shops = new Map(nearest.map((l) => [l, shopsOn(onLevel(plan, l))])), least = Math.max(1, Math.max(0, ...shops.values()) * MAIN_SHARE)
    const main = (l: number) => shops.get(l)! >= least
    const at = plans.find(main) ?? nearest.find(main)
    if (at !== undefined) return at
  }
  return plans[0] ?? nearest[0] ?? 0
}
