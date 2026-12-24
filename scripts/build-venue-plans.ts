// Builds public/venues/ from Overpass answers saved by hand: see docs/INDOOR.md.
//   npx vite-node scripts/build-venue-plans.ts <folder with hub*.json> scripts/world-venues.txt
import { mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { toFeatures } from '../src/lib/indoor'
import { metresBetween } from '../src/lib/mapboxIndoor'
import { isPlan, onLevel, openingLevel, planOf } from '../src/lib/venuePlan'
import type { WorldVenue } from '../src/lib/worldVenues'

const [folder, list] = process.argv.slice(2)
type El = Parameters<typeof toFeatures>[0][number]
const KEEP = new Set(['name', 'ref', 'level', 'level:ref', 'indoor', 'shop', 'amenity', 'highway', 'building', 'leisure', 'aeroway'])
const round = (p: { lat: number; lon: number } | null) => p && { lat: +p.lat.toFixed(6), lon: +p.lon.toFixed(6) }
const files = readdirSync(folder).filter((f) => /^hub\d+\.json$/.test(f)).map((f) => JSON.parse(readFileSync(join(folder, f), 'utf8')) as { osm3s: { timestamp_osm_base: string }; elements: El[] })
const elements = [...new Map(files.flatMap((f) => f.elements).map((e) => [`${e.type}/${e.id}`, e])).values()]
const out = 'public/venues'
rmSync(out, { recursive: true, force: true })
mkdirSync(out, { recursive: true })
const venues: WorldVenue[] = []
for (const line of readFileSync(list, 'utf8').trim().split('\n')) {
  const [id, name, shortName, lat, lon, radius, kind] = line.split('|')
  const venue = { id, name, shortName, latitude: +lat, longitude: +lon, radius: +radius, kind } as WorldVenue
  const near = elements.filter((e) => {
    const p = e.type === 'node' ? { lat: e.lat!, lon: e.lon! } : (e.geometry ?? e.members?.flatMap((m) => m.geometry ?? []))?.find(Boolean)
    return p && metresBetween(venue, { latitude: p.lat, longitude: p.lon }) <= venue.radius * 1.15
  }).map((e) => ({
    type: e.type, id: e.id, tags: Object.fromEntries(Object.entries(e.tags ?? {}).filter(([k]) => KEEP.has(k))),
    ...(e.lat !== undefined ? round({ lat: e.lat, lon: e.lon! }) : {}),
    ...(e.geometry ? { geometry: e.geometry.map(round) } : {}),
    ...(e.members ? { members: e.members.filter((m) => m.geometry).map((m) => ({ role: m.role, geometry: m.geometry!.map(round) })) } : {}),
  })) as El[]
  const plan = planOf(toFeatures(near), venue)
  // Only a venue whose plan holds up on its opening floor is offered.
  const ok = isPlan(onLevel(plan, openingLevel(plan)))
  console.log(ok ? 'yes' : 'no ', id, near.length, plan.levels.map((l) => `${plan.nameOf(l)}:${onLevel(plan, l).length}`).join(' '))
  if (!ok) continue
  venues.push(venue)
  writeFileSync(join(out, `${id}.json`), JSON.stringify({ elements: near }))
}
writeFileSync(join(out, 'index.json'), JSON.stringify({ osmBase: files.map((f) => f.osm3s.timestamp_osm_base).sort()[0], venues }))
