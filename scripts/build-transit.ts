// Builds public/transit/: the lines and stations of cities whose routes OpenStreetMap has by colour.
// Needs a folder of Overpass answers, tr-<city>.json (docs/TRANSIT.md has the query):
//
//   npx vite-node scripts/build-transit.ts <folder>
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { buildTransit, parseMTA } from '../src/lib/transitBuild'
import type { CityEntry } from '../src/lib/transitCities'

const CITIES = JSON.parse(readFileSync(fileURLToPath(new URL('./transit-cities.json', import.meta.url)), 'utf8')) as CityEntry[]
const source = process.argv[2] && resolve(process.argv[2])
if (!source) { console.error('Usage: npx vite-node scripts/build-transit.ts <folder of answers>'); process.exit(1) }
const out = join(fileURLToPath(new URL('..', import.meta.url)), 'public/transit')
mkdirSync(out, { recursive: true })
const built: CityEntry[] = []
for (const { id, name, box } of CITIES) {
  const file = join(source, `tr-${id}.json`)
  // A city not fetched this time keeps the file it has.
  if (!existsSync(file)) { if (existsSync(join(out, `${id}.json`))) built.push({ id, name, box }); else console.warn(`${name}: no answer, left out`); continue }
  const answer = JSON.parse(readFileSync(file, 'utf8'))
  if (answer.remark) throw new Error(`${name}: a partial answer: ${answer.remark}`)
  // New York's subway stations are the MTA's own list.
  const mta = id === 'newyork' ? parseMTA(JSON.parse(readFileSync(join(source, 'mta-stations.json'), 'utf8'))) : undefined
  const [south, west, north, east] = box
  const data = buildTransit(answer.elements, { id, name, box: { south, west, north, east }, osmBase: answer.osm3s.timestamp_osm_base }, mta)
  const text = JSON.stringify(data) + '\n'
  writeFileSync(join(out, `${id}.json`), text)
  built.push({ id, name, box })
  console.log(name.padEnd(16), String(Math.round(text.length / 1024)).padStart(5), 'KB', data.lines.length, 'lines', data.stations.length, 'stations', new Set(data.lines.map((l) => l.colour)).size, 'colours')
}
writeFileSync(join(out, 'index.json'), JSON.stringify({ cities: built }) + '\n')
