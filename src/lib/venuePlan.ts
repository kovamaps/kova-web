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

/** Half floors (a ramp, a landing on -0.5) join the floor nearest the street; one with a sign of its
 *  own ("3A" on 3.5) stays a floor. */
const settle = (level: number, signed: Set<number>) => {
  if (Number.isInteger(level) || signed.has(level)) return level
  const down = Math.trunc(level), rest = Math.abs(level - down)
  return (rest > 0.5 ? down + Math.sign(level) : down) + 0
}

/** Without the shops across the street, where the building's outline is mapped and holds most of the
 *  places: those on their own spot outside it, and outside every room, go. */
function indoors(features: GeoJSON.Feature[]): GeoJSON.Feature[] {
  const rings = features.flatMap((f) => (f.geometry.type === 'Polygon' ? [{ ring: f.geometry.coordinates[0].map(([lon, lat]) => ({ lon, lat })), walls: props(f).kind === 'footprint' }] : []))
  if (!rings.some((r) => r.walls)) return features
  const lone = features.filter((f) => f.geometry.type === 'Point' && !(props(f) as { label?: boolean }).label)
  const out = new Set(lone.filter((f) => { const [lon, lat] = (f.geometry as GeoJSON.Point).coordinates; return !rings.some((r) => inside({ lat, lon }, r.ring)) }))
  return out.size * 2 > lone.length ? features : features.filter((f) => !out.has(f))
}

/** Fewer things than this on a floor and it's a stray tag, or an office upstairs. */
const FLOOR_MIN = 3

export function planOf(all: GeoJSON.Feature[], venue: Venue | null): VenuePlan {
  const cut = venue ? all.filter((f) => { const c = cornerOf(f); return !!c && metresBetween(c, venue) <= venue.radius * 1.15 }) : all
  if (!cut.length) return NO_PLAN
  const near = indoors(cut)
  const signed = new Set(near.flatMap((f) => Object.keys(props(f).signs ?? {}).map(Number)))
  const counts = new Map<number, number>()
  const features = near.map((f) => {
    const raw = props(f).levels ?? []
    const levels = [...new Set(raw.map((l) => settle(l, signed)))]
    // A shape's label is the same thing again, and a lift through forty floors says nothing of them.
    if (!(props(f) as { label?: boolean }).label && raw.length <= 6) for (const l of levels) counts.set(l, (counts.get(l) ?? 0) + 1)
    return raw.length ? { ...f, properties: { ...f.properties, levels } } : f
  })
  const enough = [...counts].filter(([, n]) => n >= FLOOR_MIN).map(([l]) => l)
  const levels = (enough.length ? enough : [...counts.keys()]).sort((a, b) => b - a)
  // A floor between two that count is a floor.
  for (const l of counts.keys()) if (!levels.includes(l) && l < levels[0] && l > levels[levels.length - 1]) levels.push(l)
  levels.sort((a, b) => b - a)
  const signs = floorNames(features.map((f) => props(f).signs ?? {}), levels)
  // "EG" and "3. UG" beside "B1" and "B2" read as two buildings: words are used when every floor has one.
  const names = signs.size < levels.length && [...signs.values()].some((s) => !/^(?:[A-Z]?\d+[A-Z]?|[A-Z])$/.test(s)) ? new Map<number, string>() : signs
  return { features, levels, nameOf: (l) => names.get(l) ?? levelLabel(l) }
}

/** What's drawn on one floor. The building's own outline is on all of them. */
export const onLevel = (plan: VenuePlan, level: number): GeoJSON.Feature[] => plan.features.filter((f) => {
  const { levels = [], kind } = props(f)
  return levels.length ? levels.includes(level) : kind === 'footprint' || !plan.levels.length
})

/** Whether a floor is mapped well enough to stand in for the base map there: rooms, or places by the
 *  dozen. Three shops tagged with a level aren't a plan. */
export function isPlan(features: GeoJSON.Feature[]): boolean {
  let rooms = 0, places = 0
  for (const f of features) {
    const p = props(f)
    if (p.point) places += p.name ? 1 : 0
    else if (f.geometry.type === 'Polygon' && p.kind !== 'footprint') rooms++
  }
  return rooms >= 6 || places >= 12
}

/** The floor a venue opens on: the street's, or the one nearest to it that is mapped as a plan (the
 *  Oculus's shops are all below ground). */
export function openingLevel(plan: VenuePlan): number {
  const nearest = [...plan.levels].sort((a, b) => Math.abs(a) - Math.abs(b) || b - a)
  return nearest.find((l) => isPlan(onLevel(plan, l))) ?? nearest[0] ?? 0
}
