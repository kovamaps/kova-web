// Builds the JFK, LGA and EWR directories the web app serves (public/indoor/<code>.json) from the
// iPhone app's OpenStreetMap cells (kova-maps-ios `IndoorCells/`, synced by its
// Scripts/nyc_airport_sync.py). Nothing here comes from Mapbox, Apple or Google.
//
//   npx vite-node scripts/build-nyc-airports.ts <path to IndoorCells>
//
// See docs/INDOOR.md. Data © OpenStreetMap contributors, ODbL 1.0.
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { buildAirport, type OsmElement } from '../src/lib/airportBuild'
import { cellsIn } from '../src/lib/indoor'
import { BUNDLED_VENUES } from '../src/lib/venues'

// The boxes nyc_airport_sync.py covers, and when Overpass's data was from for each.
const AIRPORTS = {
  JFK: { south: 40.635, west: -73.797, north: 40.652, east: -73.771, osmBase: '2026-12-22T21:59:33Z' },
  LGA: { south: 40.767, west: -73.889, north: 40.779, east: -73.857, osmBase: '2026-12-22T22:01:34Z' },
  EWR: { south: 40.68, west: -74.19, north: 40.7, east: -74.172, osmBase: '2026-12-22T22:00:36Z' },
}

const source = process.argv[2] && resolve(process.argv[2])
if (!source || !existsSync(source)) {
  console.error('Usage: npx vite-node scripts/build-nyc-airports.ts <path to IndoorCells>')
  process.exit(1)
}
const out = join(fileURLToPath(new URL('..', import.meta.url)), 'public/indoor')
mkdirSync(out, { recursive: true })
for (const [code, { osmBase, ...box }] of Object.entries(AIRPORTS)) {
  const elements: OsmElement[] = []
  for (const { row, col } of cellsIn(box, 100)) {
    // Every cell of the box must be there: a missing one would quietly lose a concourse.
    const cell = JSON.parse(readFileSync(join(source, `indoor_${row}_${col}.json`), 'utf8')) as { elements: OsmElement[]; remark?: string }
    if (cell.remark) throw new Error(`${row}_${col} is a partial answer: ${cell.remark}`)
    elements.push(...cell.elements)
  }
  const venue = BUNDLED_VENUES.find((v) => v.shortName === code)!
  const data = buildAirport(elements, { code, latitude: venue.latitude, longitude: venue.longitude, radius: venue.radius, osmBase })
  const file = join(out, `${code.toLowerCase()}.json`)
  writeFileSync(file, JSON.stringify(data) + '\n')
  const counts: Record<string, number> = {}
  for (const p of data.places) counts[p.category] = (counts[p.category] ?? 0) + 1
  console.log(code, data.places.length, 'places', counts, [...new Set(data.outlines.map((o) => o.terminal))])
}
