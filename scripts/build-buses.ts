// Builds public/buses/: the bus routes of the cities in transit-cities.json. Needs a folder of
// answers, bus-<city>.json (scripts/fetch-map-data.mjs gets them):
//
//   npx vite-node scripts/build-buses.ts <folder>
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { buildBuses } from '../src/lib/busBuild'
import type { CityEntry } from '../src/lib/transitCities'

const CITIES = JSON.parse(readFileSync(fileURLToPath(new URL('./transit-cities.json', import.meta.url)), 'utf8')) as CityEntry[]
const source = process.argv[2] && resolve(process.argv[2])
if (!source) { console.error('Usage: npx vite-node scripts/build-buses.ts <folder of answers>'); process.exit(1) }
const out = join(fileURLToPath(new URL('..', import.meta.url)), 'public/buses')
mkdirSync(out, { recursive: true })
for (const { id, name, box } of CITIES) {
  const file = join(source, `bus-${id}.json`)
  // A city not fetched this time keeps the file it has.
  if (!existsSync(file)) { if (!existsSync(join(out, `${id}.json`))) console.warn(`${name}: no answer, left out`); continue }
  const answer = JSON.parse(readFileSync(file, 'utf8'))
  const data = buildBuses(answer.features, { id, lat: (box[0] + box[2]) / 2, osmBase: answer.postpass_properties.timestamp })
  const text = JSON.stringify(data) + '\n'
  writeFileSync(join(out, `${id}.json`), text)
  console.log(name.padEnd(18), String(Math.round(text.length / 1024)).padStart(5), 'KB', data.routes.length, 'routes', data.lines.length, 'streets')
}
