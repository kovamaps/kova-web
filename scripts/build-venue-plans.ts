// Builds public/venues/ from what scripts/fetch-map-data.mjs saved: see docs/INDOOR.md.
//   npx vite-node scripts/build-venue-plans.ts <folder with venue-*.json>
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { toFeatures } from '../src/lib/indoor'
import { metresBetween } from '../src/lib/mapboxIndoor'
import { isPlan, metresTo, onLevel, openingLevel, planOf } from '../src/lib/venuePlan'
import type { WorldVenue } from '../src/lib/worldVenues'

const [folder] = process.argv.slice(2)
if (!folder) { console.error('Usage: npx vite-node scripts/build-venue-plans.ts <folder>'); process.exit(1) }
type El = Parameters<typeof toFeatures>[0][number]
type Tags = Record<string, string>
interface Answer { postpass_properties?: { timestamp?: string }; features: { geometry: GeoJSON.Geometry; properties: { osm_type: 'N' | 'W' | 'R'; osm_id: number; tags: Tags } }[] }
const KEEP = new Set(['name', 'ref', 'level', 'level:ref', 'indoor', 'room', 'shop', 'amenity', 'vending', 'highway', 'building', 'leisure', 'aeroway', 'tourism', 'railway', 'railway:track_ref', 'destination', 'kova:footprint'])
/** A station's own: a subway under a mall isn't one of the mall's floors. */
const isRailway = (t: Tags) => !!t.railway
const isStadium = (t: Tags) => t.leisure === 'stadium' || /^(stadium|arena)$/.test(t.building ?? '')

const point = ([lon, lat]: GeoJSON.Position) => ({ lat: +lat.toFixed(6), lon: +lon.toFixed(6) })
/** An answer's row as the element the app reads (Overpass's shape, which the nightly cells have). */
function toElement({ geometry: g, properties: p }: Answer['features'][number]): El[] {
  const base = { id: p.osm_id, tags: p.tags }
  if (g.type === 'Point') return p.osm_type === 'N' ? [{ type: 'node', ...base, ...point(g.coordinates) }] : []
  const polygons = g.type === 'Polygon' ? [g.coordinates] : g.type === 'MultiPolygon' ? g.coordinates : []
  const lines = g.type === 'LineString' ? [g.coordinates] : g.type === 'MultiLineString' ? g.coordinates : []
  if (p.osm_type === 'R') return polygons.length ? [{ type: 'relation', ...base, members: polygons.flatMap((rings) => rings.map((r, i) => ({ role: i ? 'inner' : 'outer', geometry: r.map(point) }))) }] : []
  const line = polygons[0]?.[0] ?? lines[0]
  return line ? [{ type: 'way', ...base, geometry: line.map(point) }] : []
}
/** Concourses drawn from the owners' deeds are tagged as tunnels: "East End Concourse (NJ Transit)". */
function concourse(e: El): El {
  const t = e.tags!
  return t.man_made === 'tunnel' && t.level && /concourse/i.test(t.description ?? '') ? { ...e, tags: { indoor: 'area', level: t.level, name: t.name ?? t.description } } : e
}
/** Places whose floor we know though nobody has tagged it, with why. */
const FLOORS = JSON.parse(readFileSync(new URL('./venue-floors.json', import.meta.url), 'utf8')) as Record<string, { level: string; nodes: number[] }[]>
const corners = (e: El) => (e.type === 'node' ? [{ lat: e.lat!, lon: e.lon! }] : (e.geometry ?? e.members?.flatMap((m) => m.geometry ?? []) ?? [])).filter((p) => !!p)

const out = 'public/venues'
const list = readFileSync(new URL('./world-venues.txt', import.meta.url), 'utf8').trim().split('\n').map((l) => l.split('|'))
mkdirSync(out, { recursive: true })
const before: { osmBase?: string; venues: WorldVenue[] } = existsSync(join(out, 'index.json')) ? JSON.parse(readFileSync(join(out, 'index.json'), 'utf8')) : { venues: [] }
const venues: WorldVenue[] = [], bases: string[] = []
for (const [id, name, shortName, lat, lon, radius, kind] of list) {
  const venue = { id, name, shortName, latitude: +lat, longitude: +lon, radius: +radius, kind } as WorldVenue
  const file = join(out, `${id}.json`)
  // A venue not fetched this time keeps the plan it has.
  if (!existsSync(join(folder, `venue-${id}.json`))) {
    if (before.venues.some((v) => v.id === id)) { venues.push(venue); bases.push(JSON.parse(readFileSync(file, 'utf8')).osmBase ?? before.osmBase ?? '') }
    else console.warn('?  ', id, 'not fetched')
    continue
  }
  const answer = JSON.parse(readFileSync(join(folder, `venue-${id}.json`), 'utf8')) as Answer
  const osmBase = answer.postpass_properties?.timestamp ?? ''
  const all = answer.features.flatMap(toElement).map(concourse).map((e) => {
    const known = e.type === 'node' && !e.tags!.level ? FLOORS[id]?.find((f) => f.nodes.includes(e.id)) : undefined
    // "Tracks 9/10": where a lift goes is the only name it has.
    return known ? { ...e, tags: { ...e.tags, level: known.level, ...(e.tags!.highway === 'elevator' && !e.tags!.name && e.tags!.description ? { name: e.tags!.description } : {}) } } : e
  })
  // A stadium's outline is marked as its walls here and not in the app: Madison Square Garden's would
  // hide Penn Station under it.
  const walls = kind === 'other' ? all.filter((e) => isStadium(e.tags!) && corners(e).some((p) => metresBetween(venue, { latitude: p.lat, longitude: p.lon }) <= venue.radius)) : []
  for (const w of walls) w.tags = { name: w.tags!.name ?? '', 'kova:footprint': 'yes' }
  const rings = walls.flatMap((w) => [w.geometry, ...(w.members ?? []).filter((m) => m.role === 'outer').map((m) => m.geometry)]).flatMap((g) => (g ? [g.map((p) => [p!.lon, p!.lat])] : []))
  const near = all.filter((e) => {
    const t = e.tags!, at = corners(e)
    if (isRailway(t) && (kind !== 'station' || ((t.railway === 'rail' || t.railway === 'subway') && !t.level))) return false
    // Restaurants across the street from a stadium have a level too.
    if (rings.length && !at.some((p) => rings.some((r) => metresTo(p.lat, p.lon, r) <= 15))) return false
    const reach = t.railway === 'platform' || t.railway === 'rail' || t.railway === 'subway' ? at : at.slice(0, 1)
    return reach.some((p) => metresBetween(venue, { latitude: p.lat, longitude: p.lon }) <= venue.radius * 1.15)
  }).map((e) => ({ ...e, tags: Object.fromEntries(Object.entries(e.tags!).filter(([k, v]) => KEEP.has(k) && v)) })) as El[]
  const drawn = near.filter((e) => toFeatures([e]).length)
  const plan = planOf(toFeatures(drawn), venue)
  // Only a venue whose plan holds up on its opening floor is offered.
  const ok = plan.levels.length > 0 && isPlan(onLevel(plan, openingLevel(plan)))
  console.log(ok ? 'yes' : 'no ', id, drawn.length, `opens ${plan.nameOf(openingLevel(plan))}`, plan.levels.map((l) => `${plan.nameOf(l)}:${onLevel(plan, l).length}`).join(' '))
  if (!ok) continue
  venues.push(venue)
  bases.push(osmBase)
  writeFileSync(file, JSON.stringify({ osmBase, elements: drawn }))
}
for (const v of before.venues) if (!venues.some((w) => w.id === v.id)) rmSync(join(out, `${v.id}.json`), { force: true })
writeFileSync(join(out, 'index.json'), JSON.stringify({ osmBase: bases.sort()[0], venues }))
